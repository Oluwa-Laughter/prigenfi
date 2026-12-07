import { z } from "zod";
import { createPublicClient, type Hex, http } from "viem";
import { sepolia } from "viem/chains";
import type { EvidenceReceipt } from "@prigenfi/shared/proposal-evidence";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import { attachOwnerEvidence } from "@/lib/agent-accounts/proposals";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const idSchema = z.uuid();

/** Server-side Sepolia receipt read. The RPC URL is never echoed. */
function sepoliaReceiptReader() {
  const rpc = process.env.SEPOLIA_RPC_URL;
  if (!rpc) return null;
  try {
    if (new URL(rpc).protocol !== "https:") return null;
  } catch {
    return null;
  }
  const client = createPublicClient({
    chain: sepolia,
    transport: http(rpc, { timeout: 10_000, retryCount: 1 }),
  });
  return async (hash: Hex): Promise<EvidenceReceipt | null> => {
    const receipt = await client
      .getTransactionReceipt({ hash })
      .catch(() => null);
    if (!receipt) return null;
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    return {
      status: receipt.status,
      from: receipt.from,
      to: receipt.to,
      blockNumber: receipt.blockNumber,
      blockTimestamp: block.timestamp,
      logs: receipt.logs.map((log) => ({
        address: log.address,
        topics: log.topics,
      })),
    };
  };
}

/**
 * Link a Sepolia transaction the owner signed themselves to an APPROVED
 * confidential vault deposit proposal. The server verifies the receipt
 * against the proposal's vault before recording public facts only (step,
 * hash, block, contract, batch id). Never an amount; never a signature.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("evidence", owner.address)))
      return rateLimited();
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success)
      return reply({ error: "INVALID_PROPOSAL_ID" }, 400);
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const reader = sepoliaReceiptReader();
    const result = await attachOwnerEvidence(
      owner,
      id,
      body,
      reader ?? (async () => null),
    );
    switch (result.status) {
      case "invalid":
        return reply({ error: "INVALID_EVIDENCE" }, 400);
      case "not_found":
        return reply({ error: "PROPOSAL_NOT_FOUND" }, 404);
      case "not_allowed":
        return reply(
          { error: "EVIDENCE_NOT_ALLOWED", reason: result.reason },
          409,
        );
      case "conflict":
        return reply({ error: "EVIDENCE_CONFLICT" }, 409);
      case "unverifiable":
        return reply(
          {
            error: reader ? "RECEIPT_UNAVAILABLE" : "SERVER_RPC_NOT_CONFIGURED",
          },
          503,
        );
      case "rejected":
        return reply(
          { error: "EVIDENCE_REJECTED", reason: result.reason },
          422,
        );
      default:
        return reply({
          proposal: result.proposal,
          replayed: result.status === "replayed",
          executionAllowed: false,
          transactionSent: false,
        });
    }
  } catch (error) {
    return apiError(error);
  }
}
