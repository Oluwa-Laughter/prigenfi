"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useGrantPermit, useHasPermit } from "@zama-fhe/react-sdk";
import {
  useBatch,
  useClaim,
  useDeposit,
  useQuit,
  useRedeem,
} from "@zama-fhe/react-sdk/vaults";
import type { Vault, VaultGroup } from "@zama-fhe/sdk/vaults";
import { useConfig, usePublicClient } from "wagmi";
import { erc20Abi, parseAbi, type Address, type Hex } from "viem";
import { confidentialAssets, exactUnits } from "@prigenfi/shared";
import {
  type ConfidentialVaultCatalogEntry,
  sdkVaultFromCatalog,
} from "@prigenfi/shared/confidential-vaults";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";
import { runConfidentialVaultLiveCheck } from "@prigenfi/shared/confidential-vault-status";
import { VerifiedToken } from "@/components/confidential-panel";
import { ZamaScope } from "@/components/zama-scope";
import {
  addBatchRefs,
  readBatchRefs,
  removeBatchRef,
  type StoredBatchRef,
  vaultPromptPlan,
} from "@/lib/vault-batch-refs";
import { describeVaultError } from "./vault-errors";
import { assertWalletOnSepolia, WRONG_CHAIN_MESSAGE } from "@/lib/wallet-chain";

const SEPOLIA = 11155111;
const MAX_GROUP = 4;
const catalog = PINNED_CONFIDENTIAL_VAULT_CATALOG;
const isOperatorAbi = parseAbi([
  "function isOperator(address holder, address spender) view returns (bool)",
]);

const STATE_STEPS = ["pending", "dispatched", "finalized"] as const;
const STATE_TEXT: Record<string, string> = {
  pending: "Pending: collecting joins",
  dispatched: "Dispatched: waiting for the vault",
  finalized: "Finalized: ready to claim",
  canceled: "Canceled: quit to take the deposit back",
};

const EVIDENCE_TEXT: Record<string, string> = {
  SIGN_IN_REQUIRED: "sign in on My agents to link it automatically",
  RATE_LIMITED: "too many requests; try again in a minute",
  RECEIPT_UNAVAILABLE: "the server could not read the receipt yet",
  SERVER_RPC_NOT_CONFIGURED: "this server has no Sepolia RPC configured",
  EVIDENCE_REJECTED: "the server did not accept the transaction",
  EVIDENCE_NOT_ALLOWED: "the proposal is no longer approved",
};

function newKey() {
  return crypto.randomUUID();
}

/** A public Sepolia transaction, shortened, with its full hash to copy. */
function TxLink({ label, hash }: { label: string; hash: Hex }) {
  return (
    <p className="vault-tx">
      {label}{" "}
      <a
        href={`https://sepolia.etherscan.io/tx/${hash}`}
        target="_blank"
        rel="noreferrer"
        title={hash}
      >
        {hash.slice(0, 10)}…{hash.slice(-6)}
      </a>{" "}
      <button
        type="button"
        className="agent-account-secondary"
        onClick={() => void navigator.clipboard?.writeText(hash)}
      >
        Copy hash
      </button>
    </p>
  );
}

/**
 * Link a join or claim to an approved proposal through the existing evidence
 * API. The body holds only the hash, the step and an idempotency key.
 */
async function linkEvidence(
  proposalId: string,
  step: "deposit-join" | "claim",
  txHash: Hex,
): Promise<string> {
  const res = await fetch(
    `/api/proposals/${encodeURIComponent(proposalId)}/evidence`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ txHash, step, idempotencyKey: newKey() }),
    },
  );
  if (res.ok) return "Linked to the proposal and checked on Sepolia.";
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  const code = body.error ?? `HTTP_${res.status}`;
  return `Not linked: ${EVIDENCE_TEXT[code] ?? code}. You can link it from the proposal inbox.`;
}

function useStoredRefs(owner: Address) {
  const [refs, setRefs] = useState<StoredBatchRef[]>([]);
  useEffect(() => {
    setRefs(readBatchRefs(window.localStorage, owner, SEPOLIA));
  }, [owner]);
  return {
    refs,
    add: (next: StoredBatchRef[]) =>
      setRefs(addBatchRefs(window.localStorage, owner, SEPOLIA, next)),
    remove: (ref: StoredBatchRef) =>
      setRefs(removeBatchRef(window.localStorage, owner, SEPOLIA, ref)),
  };
}

export default function VaultFlow({
  address,
  proposalId,
  initialVaultId,
}: {
  address: Address;
  proposalId?: string;
  initialVaultId?: string;
}) {
  return (
    <ZamaScope>
      <VaultFlowInner
        address={address}
        proposalId={proposalId}
        initialVaultId={initialVaultId}
      />
    </ZamaScope>
  );
}

function VaultFlowInner({
  address,
  proposalId,
  initialVaultId,
}: {
  address: Address;
  proposalId?: string;
  initialVaultId?: string;
}) {
  const publicClient = usePublicClient({ chainId: SEPOLIA });
  const wagmiConfig = useConfig();
  const stored = useStoredRefs(address);
  const [side, setSide] = useState<"deposit" | "redeem">("deposit");
  const [mode, setMode] = useState<"single" | "group">("single");
  const [vaultId, setVaultId] = useState(
    catalog.vaults.some((v) => v.id === initialVaultId)
      ? (initialVaultId as string)
      : catalog.vaults[0].id,
  );
  const selected = catalog.vaults.find(
    (v) => v.id === vaultId,
  ) as ConfidentialVaultCatalogEntry;
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<
    "idle" | "checking" | "signing" | "done" | "failed"
  >("idle");
  const [message, setMessage] = useState("");
  const [liveBlock, setLiveBlock] = useState<string | null>(null);

  // Group members share the chosen vault's confidential asset (SDK rule).
  const groupCandidates = catalog.vaults.filter(
    (v) =>
      v.id !== selected.id &&
      v.confidentialAsset.address === selected.confidentialAsset.address,
  );
  const members = useMemo(
    () =>
      mode === "group"
        ? [
            selected,
            ...groupCandidates.filter((v) => groupIds.includes(v.id)),
          ].slice(0, MAX_GROUP)
        : [selected],
    [mode, selected, groupCandidates, groupIds],
  );
  const groupReady = mode === "single" || members.length >= 2;
  const token =
    side === "deposit"
      ? selected.confidentialAsset.address
      : selected.confidentialShare.address;
  const tokenSymbol =
    (side === "deposit"
      ? selected.confidentialAsset.symbol
      : selected.confidentialShare.symbol) ?? "token";

  const decimals = useQuery({
    queryKey: ["vault-token-decimals", token],
    enabled: Boolean(publicClient),
    staleTime: Infinity,
    queryFn: () =>
      publicClient!.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "decimals",
      }),
  });
  const permit = useHasPermit({ contractAddresses: [token] });
  const grant = useGrantPermit();
  const missingRouterApprovals = useQuery({
    queryKey: [
      "router-approvals",
      address,
      side,
      mode,
      members.map((m) => m.id).join(","),
    ],
    enabled: Boolean(publicClient) && side === "redeem" && mode === "group",
    queryFn: async () => {
      const approved = await Promise.all(
        members.map((m) =>
          publicClient!.readContract({
            address: m.confidentialShare.address,
            abi: isOperatorAbi,
            functionName: "isOperator",
            args: [address, catalog.router],
          }),
        ),
      );
      return approved.filter((ok) => !ok).length;
    },
  });
  const plan = vaultPromptPlan({
    side,
    mode,
    hasPermit: permit.data === true,
    shareTokensMissingRouterApproval:
      missingRouterApprovals.data ?? members.length,
  });

  const deposit = useDeposit();
  const redeem = useRedeem();
  const shieldAsset = confidentialAssets.find(
    (a) => a.address === selected.confidentialAsset.address,
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    setLiveBlock(null);
    if (!publicClient || decimals.data === undefined || !groupReady) return;
    let units: bigint;
    try {
      units = exactUnits(amount.trim(), decimals.data);
      if (units <= 0n) throw new Error();
    } catch {
      setStage("failed");
      setMessage("Enter a positive amount with at most the token's decimals.");
      return;
    }
    // A fresh live check of exactly these vaults, right before signing.
    setStage("checking");
    try {
      const live = await runConfidentialVaultLiveCheck(
        { ...catalog, vaults: members },
        publicClient,
      );
      if (live.status === "unavailable" || !("results" in live)) {
        setStage("failed");
        setMessage(
          "Live vault check unavailable. Nothing was signed; try again.",
        );
        return;
      }
      const ok = live.results.every(
        (r) =>
          r.status === "consistent" && (side === "redeem" || r.acceptsDeposits),
      );
      if (live.status !== "consistent" || !ok) {
        setStage("failed");
        setMessage(
          "A vault no longer matches the pinned registry or is not accepting joins. Nothing was signed.",
        );
        return;
      }
      setLiveBlock(live.blockNumber);
    } catch {
      setStage("failed");
      setMessage("Live vault check failed. Nothing was signed.");
      return;
    }
    try {
      await assertWalletOnSepolia(wagmiConfig);
    } catch {
      setStage("failed");
      setMessage(WRONG_CHAIN_MESSAGE);
      return;
    }
    setStage("signing");
    const vaults = members.map((m) => sdkVaultFromCatalog(m) as Vault);
    const variables =
      mode === "single"
        ? { vault: vaults[0], amount: units }
        : {
            group: {
              id: `prigenfi-${members.map((m) => m.id).join("+")}`,
              vaults: vaults as [Vault, Vault, ...Vault[]],
            } satisfies VaultGroup,
            vaultId: selected.id,
            amount: units,
          };
    try {
      const outcome = await (side === "deposit" ? deposit : redeem).mutateAsync(
        variables,
      );
      setAmount("");
      const txHash = outcome.txHashes[outcome.txHashes.length - 1];
      stored.add(
        outcome.batches.map((b) => ({
          vaultId: b.vaultId,
          side,
          chainId: b.chainId,
          batcher: b.batcher,
          batchId: b.batchId,
          txHash: txHash.toLowerCase() as Hex,
          joinedAt: new Date().toISOString(),
          ...(proposalId ? { proposalId } : {}),
        })),
      );
      let linked = "";
      if (proposalId && side === "deposit")
        linked = " " + (await linkEvidence(proposalId, "deposit-join", txHash));
      setStage("done");
      setMessage(
        `Joined ${outcome.batches.length === 1 ? "one batch" : `${outcome.batches.length} batches`} in ${outcome.txHashes.length} transaction${outcome.txHashes.length === 1 ? "" : "s"}. The batch reference is saved in this browser only.${linked}`,
      );
    } catch (e) {
      setStage("failed");
      const reason = describeVaultError(e);
      setMessage(`${reason.message} (code: ${reason.code})`);
    }
  }

  return (
    <div className="vault-flow">
      <section className="vault-flow-step" aria-labelledby="vault-choose">
        <h3 id="vault-choose">1. Choose a vault</h3>
        <div className="vault-flow-row">
          <label>
            Action{" "}
            <select
              value={side}
              onChange={(e) => setSide(e.target.value as "deposit" | "redeem")}
            >
              <option value="deposit">Deposit</option>
              <option value="redeem">Redeem shares</option>
            </select>
          </label>
          <label>
            Vault{" "}
            <select
              value={vaultId}
              onChange={(e) => {
                setVaultId(e.target.value);
                setGroupIds([]);
              }}
            >
              {catalog.vaults.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <fieldset className="vault-flow-mode">
          <legend>Privacy</legend>
          <label>
            <input
              type="radio"
              name="vault-mode"
              checked={mode === "single"}
              onChange={() => setMode("single")}
            />{" "}
            Single vault: one transaction to this vault&apos;s batcher. Anyone
            watching the chain can see which vault you joined, but not how much.
          </label>
          <label>
            <input
              type="radio"
              name="vault-mode"
              checked={mode === "group"}
              onChange={() => setMode("group")}
              disabled={groupCandidates.length === 0}
            />{" "}
            Group through the Zama router: every vault in the group gets an
            encrypted leg, so observers cannot tell which vault holds your
            amount. Redeeming later needs a router approval per share token.
          </label>
          {mode === "group" && (
            <div className="vault-flow-group">
              <p>
                Add 1 to {MAX_GROUP - 1} vaults that take{" "}
                {selected.confidentialAsset.symbol}:
              </p>
              {groupCandidates.map((v) => (
                <label key={v.id}>
                  <input
                    type="checkbox"
                    checked={groupIds.includes(v.id)}
                    disabled={
                      !groupIds.includes(v.id) &&
                      groupIds.length >= MAX_GROUP - 1
                    }
                    onChange={(e) =>
                      setGroupIds((ids) =>
                        e.target.checked
                          ? [...ids, v.id]
                          : ids.filter((id) => id !== v.id),
                      )
                    }
                  />{" "}
                  {v.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      </section>

      {side === "deposit" && (
        <section className="vault-flow-step" aria-labelledby="vault-shield">
          <h3 id="vault-shield">2. Shield if needed</h3>
          <p>
            Deposits use confidential {selected.confidentialAsset.symbol}. If
            you hold only the public token, shield it first.
          </p>
          {shieldAsset ? (
            <details className="vault-flow-shield">
              <summary>
                Open shield tools for {shieldAsset.displaySymbol}
              </summary>
              <VerifiedToken asset={shieldAsset} address={address} />
            </details>
          ) : (
            <p role="note">
              In-app shielding is not available for this asset yet.
            </p>
          )}
        </section>
      )}

      <section className="vault-flow-step" aria-labelledby="vault-sign">
        <h3 id="vault-sign">
          {side === "deposit" ? "3" : "2"}. Review and sign
        </h3>
        <p data-testid="vault-prompt-plan">
          Your wallet will ask you to confirm{" "}
          <strong>
            {plan.total} time{plan.total === 1 ? "" : "s"}
          </strong>
          :{" "}
          {[
            plan.permitSignatures > 0 &&
              "1 decryption permit signature (to check your balance)",
            plan.operatorApprovals > 0 &&
              `${plan.operatorApprovals} router operator approval${plan.operatorApprovals === 1 ? "" : "s"}`,
            `${plan.joinTransactions} join transaction`,
          ]
            .filter(Boolean)
            .join(", ")}
          .
        </p>
        {permit.data === false && (
          <button
            type="button"
            className="agent-account-secondary"
            disabled={grant.isPending}
            onClick={() => grant.mutate([token])}
          >
            Sign decryption permit first (optional)
          </button>
        )}
        <form className="agent-account-form vault-flow-form" onSubmit={submit}>
          <label>
            Amount ({tokenSymbol}){" "}
            <input
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <p className="vault-flow-note">
            The amount stays in your browser and wallet. It is encrypted before
            it leaves, and PrigenFi&apos;s server never receives it.
          </p>
          <button
            type="submit"
            className="ws-pill-button"
            disabled={
              !groupReady ||
              !amount ||
              decimals.data === undefined ||
              stage === "checking" ||
              stage === "signing"
            }
          >
            {stage === "checking"
              ? "Checking the vault live…"
              : stage === "signing"
                ? "Waiting for your wallet…"
                : side === "deposit"
                  ? "Check vault and deposit"
                  : "Check vault and redeem"}
          </button>
        </form>
        {liveBlock && (
          <p className="vault-flow-note">
            Live check passed at Sepolia block {liveBlock}.
          </p>
        )}
        {message && (
          <p
            role={stage === "failed" ? "alert" : "status"}
            className="vault-flow-message"
          >
            {message}
          </p>
        )}
      </section>

      <BatchTracker
        address={address}
        refs={stored.refs}
        onRemove={stored.remove}
      />
    </div>
  );
}

export function BatchTracker({
  address,
  refs,
  onRemove,
}: {
  address: Address;
  refs: StoredBatchRef[];
  onRemove?: (ref: StoredBatchRef) => void;
}) {
  return (
    <section className="vault-flow-step" aria-labelledby="vault-batches">
      <h3 id="vault-batches">Your batches</h3>
      <p className="vault-flow-note">
        Saved in this browser only. Clearing site data removes them; the batches
        themselves stay on-chain.
      </p>
      {refs.length === 0 ? (
        <p>No batches yet.</p>
      ) : (
        <ol className="vault-batches">
          {refs.map((ref) => (
            <BatchRow
              key={`${ref.batcher}-${ref.batchId}-${ref.side}`}
              address={address}
              stored={ref}
              onRemove={onRemove}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function BatchRow({
  address,
  stored,
  onRemove,
}: {
  address: Address;
  stored: StoredBatchRef;
  onRemove?: (ref: StoredBatchRef) => void;
}) {
  const ref = {
    chainId: stored.chainId,
    batcher: stored.batcher,
    batchId: stored.batchId,
  };
  const batch = useBatch(ref, { account: address });
  const claim = useClaim();
  const quit = useQuit();
  const wagmiConfig = useConfig();
  const [note, setNote] = useState("");
  const [claimHash, setClaimHash] = useState<Hex | null>(null);
  const name =
    catalog.vaults.find((v) => v.id === stored.vaultId)?.name ?? stored.vaultId;
  const state = batch.data?.state;
  const reached = state ? STATE_STEPS.indexOf(state as never) : -1;

  async function doClaim() {
    setNote("");
    try {
      await assertWalletOnSepolia(wagmiConfig);
    } catch {
      setNote(WRONG_CHAIN_MESSAGE);
      return;
    }
    try {
      const result = await claim.mutateAsync({ ...ref, account: address });
      setClaimHash(result.txHash);
      let linked = "";
      if (stored.proposalId && stored.side === "deposit")
        linked =
          " " + (await linkEvidence(stored.proposalId, "claim", result.txHash));
      setNote(`Claimed.${linked}`);
    } catch {
      setNote("Claim not completed.");
    }
  }
  async function doQuit() {
    setNote("");
    try {
      await assertWalletOnSepolia(wagmiConfig);
    } catch {
      setNote(WRONG_CHAIN_MESSAGE);
      return;
    }
    try {
      await quit.mutateAsync(ref);
      setNote(
        "Quit sent. If this was a group join, quit every leg of it, or observers can tell which vault you chose.",
      );
    } catch {
      setNote("Quit not completed.");
    }
  }

  return (
    <li className="vault-batch" data-state={state ?? "unavailable"}>
      <div className="vault-batch-head">
        <strong>{name}</strong>{" "}
        <span>
          {stored.side === "deposit" ? "Deposit" : "Redeem"} batch{" "}
          {stored.batchId.toString()}
        </span>
      </div>
      <ol className="vault-batch-steps" aria-label="Batch progress">
        {STATE_STEPS.map((s, i) => (
          <li
            key={s}
            data-done={state === "canceled" ? false : i <= reached}
            aria-current={state === s ? "step" : undefined}
          >
            {s}
          </li>
        ))}
        <li data-done={state === "canceled"}>canceled</li>
      </ol>
      <p role="status">
        {batch.isPending
          ? "Reading the batch on Sepolia…"
          : batch.error || !state
            ? "Batch state unavailable (Sepolia RPC did not answer)."
            : STATE_TEXT[state]}
      </p>
      <div className="agent-account-actions">
        {batch.data?.actions.includes("claim") && (
          <button
            type="button"
            className="agent-account-secondary"
            disabled={claim.isPending}
            onClick={() => void doClaim()}
          >
            Claim
          </button>
        )}
        {batch.data?.actions.includes("quit") && (
          <button
            type="button"
            className="agent-account-secondary"
            disabled={quit.isPending}
            onClick={() => void doQuit()}
          >
            Quit
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            className="agent-account-secondary"
            onClick={() => onRemove(stored)}
          >
            Forget in this browser
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
      {stored.txHash && (
        <TxLink
          label={
            stored.side === "deposit"
              ? "Join transaction"
              : "Redeem transaction"
          }
          hash={stored.txHash}
        />
      )}
      {claimHash && <TxLink label="Claim transaction" hash={claimHash} />}
    </li>
  );
}
