import {
  AGENT_SIGNATURE_ALGORITHM,
  type AgentProvenance,
  type AttestationContext,
  decodeBase64,
  proposalAttestation,
  verifyAgentSignature,
} from "@prigenfi/shared/agent-provenance";
import type { StrategyProposalDraft } from "@prigenfi/shared/strategy-proposals";
import { agentDb } from "./db";

/** Owner-registered post-quantum PUBLIC keys of agents (migration 0011). */
type Sql = ReturnType<typeof agentDb>;
type Owner = { address: string; chainId: number };

const lock = (tx: Sql, agentId: string) =>
  tx`SELECT pg_advisory_xact_lock(hashtext(${agentId + ":identity-key"}))`;

/** Replace the live key of one of the owner's live profiles. */
export async function registerIdentityKey(
  owner: Owner,
  agentId: string,
  key: { publicKey: Uint8Array; fingerprint: string },
) {
  return agentDb().begin(async (tx) => {
    await lock(tx, agentId);
    const profile = await tx`
      SELECT 1 FROM prigenfi_research_agents WHERE id=${agentId}
        AND owner_address=${owner.address} AND chain_id=${owner.chainId}
        AND host<>'prigenfi' AND revoked_at IS NULL AND expires_at>now()`;
    if (!profile.length) return null;
    await tx`UPDATE prigenfi_agent_identity_keys SET revoked_at=now()
      WHERE agent_id=${agentId} AND revoked_at IS NULL`;
    const rows = await tx<{ created_at: Date }[]>`
      INSERT INTO prigenfi_agent_identity_keys (agent_id,algorithm,public_key,fingerprint)
      VALUES (${agentId},${AGENT_SIGNATURE_ALGORITHM},
        ${Buffer.from(key.publicKey)},${key.fingerprint})
      RETURNING created_at`;
    return {
      algorithm: AGENT_SIGNATURE_ALGORITHM,
      fingerprint: key.fingerprint,
      registeredAt: rows[0].created_at.toISOString(),
    };
  });
}

export async function removeIdentityKey(owner: Owner, agentId: string) {
  return agentDb().begin(async (tx) => {
    await lock(tx, agentId);
    const rows = await tx`
      UPDATE prigenfi_agent_identity_keys k SET revoked_at=now()
      FROM prigenfi_research_agents a WHERE a.id=k.agent_id AND a.id=${agentId}
        AND a.owner_address=${owner.address} AND a.chain_id=${owner.chainId}
        AND k.revoked_at IS NULL RETURNING k.id`;
    return rows.length > 0;
  });
}

export type ProvenanceCheck =
  | { status: "unsigned" }
  | { status: "refused"; reason: ProvenanceRefusal }
  | {
      status: "verified";
      keyId: string;
      message: string;
      signature: Uint8Array;
    };
export type ProvenanceRefusal =
  "SIGNATURE_REQUIRED" | "SIGNATURE_INVALID" | "NO_IDENTITY_KEY_REGISTERED";

/**
 * Fail closed: a profile with a registered key accepts only validly signed
 * proposals. Runs in the caller's transaction, under the same lock as key
 * changes, so replacing a key takes effect for every later proposal.
 */
export async function checkProvenance(
  tx: Sql,
  context: AttestationContext,
  proposal: StrategyProposalDraft,
  provenance: AgentProvenance | undefined,
): Promise<ProvenanceCheck> {
  await lock(tx, context.profileId);
  const keys = await tx<{ id: string; public_key: Buffer }[]>`
    SELECT id,public_key FROM prigenfi_agent_identity_keys
    WHERE agent_id=${context.profileId} AND revoked_at IS NULL`;
  const key = keys[0];
  if (!key)
    return provenance
      ? { status: "refused", reason: "NO_IDENTITY_KEY_REGISTERED" }
      : { status: "unsigned" };
  if (!provenance) return { status: "refused", reason: "SIGNATURE_REQUIRED" };
  const signature = decodeBase64(provenance.signature);
  const { message } = proposalAttestation(context, proposal);
  if (
    !signature ||
    !verifyAgentSignature(new Uint8Array(key.public_key), message, signature)
  )
    return { status: "refused", reason: "SIGNATURE_INVALID" };
  return { status: "verified", keyId: key.id, message, signature };
}
