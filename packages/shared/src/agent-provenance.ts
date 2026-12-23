import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "viem";
import { z } from "zod";
import {
  type StrategyProposalDraft,
  strategyProposalSubmissionSchema,
} from "./strategy-proposals";

/**
 * Post-quantum provenance for agent proposals (ML-DSA-65, FIPS 204).
 *
 * The owner registers the PUBLIC key of an agent. From then on PrigenFi
 * accepts a proposal from that profile only with a valid signature, so a
 * stolen access key alone cannot put anything in the owner's inbox.
 *
 * Verification only. PrigenFi never creates, receives or stores an agent's
 * private key, and an agent signature is provenance: it is never wallet
 * authority, owner agreement or permission to move funds.
 */
export const AGENT_SIGNATURE_ALGORITHM = "ML-DSA-65" as const;
export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA_65_SIGNATURE_BYTES = 3309;

// DER SubjectPublicKeyInfo header for id-ml-dsa-65 (2.16.840.1.101.3.4.3.18)
// with absent parameters, followed by the 1952-byte raw key (RFC 9881).
const SPKI_PREFIX = "308207b2300b0609608648016503040312038207a100";
const SPKI_BYTES = SPKI_PREFIX.length / 2 + ML_DSA_65_PUBLIC_KEY_BYTES;

const PEM =
  /^-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*$/;

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const digest = (bytes: Uint8Array) => sha256(bytes).slice(2);

/** Strict canonical base64: exactly one encoding exists for given bytes. */
export function decodeBase64(value: string): Uint8Array | null {
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    return null;
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary) === value ? bytes : null;
}

export type ParsedAgentKey =
  | { ok: true; publicKey: Uint8Array; fingerprint: string }
  | { ok: false; reason: "PRIVATE_KEY_REFUSED" | "INVALID_PUBLIC_KEY" };

/** Parse a PEM public key as written by `openssl pkey -pubout`. */
export function parseAgentPublicKey(pem: string): ParsedAgentKey {
  if (/PRIVATE KEY/i.test(pem))
    return { ok: false, reason: "PRIVATE_KEY_REFUSED" };
  const body = PEM.exec(pem.trim())?.[1]?.replace(/[\r\n]/g, "");
  const der = body ? decodeBase64(body) : null;
  if (
    !der ||
    der.length !== SPKI_BYTES ||
    toHex(der.subarray(0, SPKI_PREFIX.length / 2)) !== SPKI_PREFIX
  )
    return { ok: false, reason: "INVALID_PUBLIC_KEY" };
  return {
    ok: true,
    publicKey: der.slice(SPKI_PREFIX.length / 2),
    fingerprint: digest(der),
  };
}

/** JSON with recursively sorted object keys and no insignificant whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

export type AttestationContext = {
  /** Exact application origin, so a signature is useless on another server. */
  origin: string;
  /** The profile behind the credential; never taken from tool input. */
  profileId: string;
  idempotencyKey: string;
};

/**
 * The exact text an agent signs. It binds the server, the profile, the retry
 * key and every field of the validated proposal.
 */
export function proposalAttestation(
  context: AttestationContext,
  proposal: StrategyProposalDraft,
) {
  const proposalSha256 = digest(
    new TextEncoder().encode(canonicalJson(proposal)),
  );
  const message = [
    "PrigenFi agent proposal attestation v1",
    `origin: ${context.origin}`,
    `profile: ${context.profileId.toLowerCase()}`,
    `idempotency-key: ${context.idempotencyKey.toLowerCase()}`,
    `proposal-sha256: ${proposalSha256}`,
  ].join("\n");
  return { message, proposalSha256 };
}

export const agentProvenanceSchema = z
  .object({
    algorithm: z.literal(AGENT_SIGNATURE_ALGORITHM),
    /** Base64 of the raw 3309-byte signature. */
    signature: z
      .string()
      .length(Math.ceil(ML_DSA_65_SIGNATURE_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type AgentProvenance = z.infer<typeof agentProvenanceSchema>;

/** Hosted submission: the shared submission plus an optional signature. */
export const hostedProposalSubmissionSchema = strategyProposalSubmissionSchema
  .extend({ provenance: agentProvenanceSchema.optional() })
  .strict();

/** Pure ML-DSA-65 with an empty context string. Never throws. */
export function verifyAgentSignature(
  publicKey: Uint8Array,
  message: Uint8Array | string,
  signature: Uint8Array,
): boolean {
  if (
    publicKey.length !== ML_DSA_65_PUBLIC_KEY_BYTES ||
    signature.length !== ML_DSA_65_SIGNATURE_BYTES
  )
    return false;
  try {
    return ml_dsa65.verify(
      signature,
      typeof message === "string" ? new TextEncoder().encode(message) : message,
      publicKey,
    );
  } catch {
    return false;
  }
}
