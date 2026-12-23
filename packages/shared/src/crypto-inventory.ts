/**
 * PrigenFi cryptographic inventory (a "cryptographic bill of materials").
 *
 * Every primitive the product relies on, who controls it, and how it fares
 * against a cryptographically relevant quantum computer (CRQC). This is a
 * planning and review artifact, not a security claim: entries record evidence
 * locations so tests can keep the inventory aligned with the code.
 *
 * Status meanings:
 * - quantum-vulnerable: broken by Shor's algorithm (ECDSA, ECDH, RSA, P-256).
 * - quantum-resistant-symmetric: symmetric/hash primitive with >=128-bit
 *   post-Grover margin at the sizes used (SHA-256, AES-256, 256-bit tokens).
 * - quantum-resistant-lattice: vendor-documented lattice construction; the
 *   claimed level is recorded, not independently verified by PrigenFi.
 * - crypto-agile: the slot can be switched to another scheme without moving
 *   assets, but every scheme currently available is quantum-vulnerable.
 * - vendor-undocumented: the vendor has not published a post-quantum position.
 * - host-dependent: depends on the hosting/runtime configuration.
 */

export const CRYPTO_INVENTORY_REVIEWED_AT = "2026-12-23";

export type QuantumStatus =
  | "quantum-vulnerable"
  | "quantum-resistant-symmetric"
  | "quantum-resistant-lattice"
  | "crypto-agile"
  | "vendor-undocumented"
  | "host-dependent";

export type CryptoOwner = "prigenfi" | "zama" | "ethereum" | "wallet" | "host";

export type CryptoInventoryEntry = {
  id: string;
  layer:
    | "auth"
    | "account"
    | "agent"
    | "confidentiality"
    | "integrity"
    | "transport";
  primitive: string;
  use: string;
  owner: CryptoOwner;
  status: QuantumStatus;
  /** Encrypted or signed data that is public forever can be harvested now and attacked later. */
  harvestNowDecryptLater: boolean;
  /** Repository file (relative path) plus a literal that must appear in it. */
  evidence:
    | { kind: "repo"; file: string; contains: string }
    | { kind: "dependency"; packageName: string; note: string }
    | { kind: "external"; note: string };
  migration: string;
};

export const CRYPTO_INVENTORY: readonly CryptoInventoryEntry[] = [
  {
    id: "siwe-eoa-signature",
    layer: "auth",
    primitive: "secp256k1 ECDSA (EIP-191 personal_sign)",
    use: "Wallet sign-in for externally owned accounts",
    owner: "wallet",
    status: "quantum-vulnerable",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/app/api/auth/verify/route.ts",
      contains: "recoverMessageAddress",
    },
    migration:
      "Prefer smart-account sign-in (ERC-1271) whose signer set can rotate to a post-quantum verifier; EOA sign-in remains until Ethereum ships post-quantum account authentication.",
  },
  {
    id: "siwe-erc1271",
    layer: "auth",
    primitive: "ERC-1271 contract signature (scheme chosen by the account)",
    use: "Smart-account sign-in with live per-request revalidation",
    owner: "wallet",
    status: "crypto-agile",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/agent-accounts/session.ts",
      contains: "verifyMessage",
    },
    migration:
      "Inherits the account's signer scheme; with the agile prototype the owner can migrate keys without a new account.",
  },
  {
    id: "auth-challenge-nonce",
    layer: "auth",
    primitive: "128-bit CSPRNG nonce, stored as SHA-256",
    use: "Single-use, short-lived SIWE challenge",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/app/api/auth/challenge/route.ts",
      contains: "randomBytes(16)",
    },
    migration:
      "None required: single use and expiring, not a long-term secret.",
  },
  {
    id: "session-token",
    layer: "auth",
    primitive: "256-bit CSPRNG token, stored as SHA-256",
    use: "HttpOnly owner sessions and hosted MCP bearer keys",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/agent-accounts/session.ts",
      contains: "randomBytes(32)",
    },
    migration:
      "None required at 256 bits; keep token and hash sizes at or above 256 bits.",
  },
  {
    id: "mcp-oauth-pkce",
    layer: "auth",
    primitive:
      "SHA-256 PKCE S256 code challenge; 256-bit CSPRNG codes and tokens stored as SHA-256",
    use: "OAuth 2.1 authorization codes, access and refresh tokens for the hosted research MCP",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/agent-accounts/oauth-policy.ts",
      contains: 'createHash("sha256").update(verifier, "ascii")',
    },
    migration:
      "None required at 256 bits; keep PKCE verifiers, codes and token hashes at or above 256 bits.",
  },
  {
    id: "authority-proof",
    layer: "auth",
    primitive: "AES-256-GCM with a 256-bit operator key",
    use: "Sealed smart-wallet authority proofs bound to a session",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/agent-accounts/authority-proof.ts",
      contains: "aes-256-gcm",
    },
    migration:
      "None required; rotate PRIGENFI_AUTH_PROOF_KEY per environment as usual.",
  },
  {
    id: "account-prototype-owner",
    layer: "account",
    primitive: "Single secp256k1 ECDSA owner (OpenZeppelin SignerECDSA)",
    use: "Owner authorization in the v0.1 account prototype",
    owner: "prigenfi",
    status: "quantum-vulnerable",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "contracts/src/accounts/PrigenAccountPrototype.sol",
      contains: "SignerECDSA(owner)",
    },
    migration:
      "Superseded by the crypto-agile v0.2 prototype; do not extend v0.1.",
  },
  {
    id: "agile-account-signers",
    layer: "account",
    primitive:
      "ERC-7913 threshold signer set (ECDSA, P-256, WebAuthn, RSA verifiers)",
    use: "Owner authorization, rotation, threshold recovery and ERC-7739 sign-in",
    owner: "prigenfi",
    status: "crypto-agile",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "contracts/src/accounts/PrigenAgileAccountPrototype.sol",
      contains: "MultiSignerERC7913",
    },
    migration:
      "Add a reviewed post-quantum ERC-7913 verifier (for example ML-DSA, Falcon/FN-DSA or SLH-DSA) and rotateSigner to it once an audited verifier and acceptable gas cost exist.",
  },
  {
    id: "agent-proposal-signature",
    layer: "agent",
    primitive:
      "ML-DSA-65 (FIPS 204) signature, verified with @noble/post-quantum",
    use: "Proving which agent wrote a proposal, once the owner registers its public key",
    owner: "prigenfi",
    status: "quantum-resistant-lattice",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "packages/shared/src/agent-provenance.ts",
      contains: "ml_dsa65.verify",
    },
    migration:
      "Provenance only, never wallet authority. The verification library has no independent third-party audit; re-review it at every upgrade and prefer Node's native ML-DSA once the pinned runtime ships it.",
  },
  {
    id: "agent-session-caller",
    layer: "agent",
    primitive:
      "Agent EOA transaction signature (secp256k1 ECDSA) checked as msg.sender",
    use: "Agent calls to SessionCallExecutor.executeSession",
    owner: "ethereum",
    status: "quantum-vulnerable",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "contracts/src/accounts/SessionCallExecutor.sol",
      contains: "executeSession",
    },
    migration:
      "Sessions are short (<=7 days) and narrow, which limits exposure; move agents to smart-account callers with agile signers once Ethereum supports post-quantum transaction authentication.",
  },
  {
    id: "guardian-recovery-signatures",
    layer: "account",
    primitive:
      "ERC-7913 guardian signatures (ECDSA, ERC-1271, P-256 verifier) over an EIP-712 recovery request",
    use: "Time-delayed guardian recovery of the owner signer set in the v0.3 account prototype",
    owner: "prigenfi",
    status: "crypto-agile",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "contracts/src/accounts/PrigenRecoverableAccountPrototype.sol",
      contains: "areValidSignaturesNow",
    },
    migration:
      "Guardians are ERC-7913 signers, so they can move to a reviewed post-quantum verifier with setGuardians; the EIP-712 digest itself is hash-based.",
  },
  {
    id: "deposit-session-caller",
    layer: "agent",
    primitive:
      "Agent EOA transaction signature (secp256k1 ECDSA) checked as msg.sender",
    use: "Agent calls to ConfidentialVaultDepositExecutor.executeJoin",
    owner: "ethereum",
    status: "quantum-vulnerable",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "contracts/src/accounts/ConfidentialVaultDepositExecutor.sol",
      contains: "executeJoin",
    },
    migration:
      "Sessions are at most 30 days, call-limited and budget-bounded; move agents to smart-account callers with agile signers once Ethereum supports post-quantum transaction authentication.",
  },
  {
    id: "agent-encrypted-budget",
    layer: "agent",
    primitive:
      "TFHE euint64 budget and spent handles compared with FHE.le and FHE.select",
    use: "Encrypted per-period spending budget of an agent deposit session (local FHEVM mocks only)",
    owner: "zama",
    status: "quantum-resistant-lattice",
    harvestNowDecryptLater: true,
    evidence: {
      kind: "repo",
      file: "contracts/src/accounts/ConfidentialVaultDepositExecutor.sol",
      contains: "FHE.select",
    },
    migration:
      "Inherits the Zama TFHE parameter claim; budgets are public ciphertexts forever, so track Zama parameter updates.",
  },
  {
    id: "ethereum-transactions",
    layer: "integrity",
    primitive: "secp256k1 ECDSA transaction signatures",
    use: "Every on-chain transaction, including deployments and UserOperation bundling",
    owner: "ethereum",
    status: "quantum-vulnerable",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "external",
      note: "Ethereum protocol; the Ethereum Foundation post-quantum roadmap targets account-abstraction-based migration.",
    },
    migration:
      "Follow Ethereum protocol upgrades; PrigenFi cannot change this unilaterally.",
  },
  {
    id: "zama-tfhe-ciphertexts",
    layer: "confidentiality",
    primitive: "TFHE (LWE/GLWE lattice) ciphertexts",
    use: "Encrypted balances and amounts on-chain",
    owner: "zama",
    status: "quantum-resistant-lattice",
    harvestNowDecryptLater: true,
    evidence: {
      kind: "dependency",
      packageName: "@zama-fhe/sdk",
      note: "Zama documents TFHE parameters as 128-bit classical and NIST level 1 post-quantum.",
    },
    migration:
      "Track Zama parameter updates; ciphertexts are public forever, so any future parameter break affects historical data. Record the parameter set in release notes.",
  },
  {
    id: "zama-user-decryption-kem",
    layer: "confidentiality",
    primitive: "ML-KEM-512 (FIPS 203) re-encryption key pair",
    use: "Delivering user-decryptable shares from the KMS to the owner's browser",
    owner: "zama",
    status: "quantum-resistant-lattice",
    harvestNowDecryptLater: true,
    evidence: {
      kind: "dependency",
      packageName: "@fhevm/sdk",
      note: "kms_lib exposes ml_kem_pke_keygen with PublicEncKeyMlKem512 types.",
    },
    migration:
      "ML-KEM-512 is NIST category 1; prefer ML-KEM-768 if Zama offers it.",
  },
  {
    id: "zama-input-proofs",
    layer: "confidentiality",
    primitive: "Zero-knowledge proof of plaintext knowledge for TFHE inputs",
    use: "Proving encrypted order inputs are well formed",
    owner: "zama",
    status: "vendor-undocumented",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "dependency",
      packageName: "@zama-fhe/sdk",
      note: "No published post-quantum position for the input proof system as of review date.",
    },
    migration:
      "Ask Zama for the proof system's post-quantum position before mainnet.",
  },
  {
    id: "zama-kms-coprocessor-attestations",
    layer: "integrity",
    primitive:
      "secp256k1 ECDSA EIP-712 signatures from KMS and coprocessor signers",
    use: "Attesting decryption results and input verification on-chain",
    owner: "zama",
    status: "quantum-vulnerable",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "dependency",
      packageName: "@fhevm/sdk",
      note: "recoverSigners() recovers 65-byte EIP-712 signatures with recoverTypedDataAddress.",
    },
    migration:
      "Vendor-controlled; a quantum adversary could forge attestations, not decrypt data. Track Zama's signer-scheme roadmap.",
  },
  {
    id: "artifact-integrity",
    layer: "integrity",
    primitive: "SHA-256 and keccak256 digests",
    use: "Pinned venue/registry snapshots and contract code identity",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "scripts/verify-confidential-swap.ts",
      contains: 'createHash("sha256")',
    },
    migration: "None required.",
  },
  {
    id: "proposal-request-hash",
    layer: "integrity",
    primitive: "SHA-256 over canonical JSON",
    use: "Idempotency check that a retried agent proposal is byte-identical",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/agent-accounts/proposals.ts",
      contains: 'createHash("sha256")',
    },
    migration: "None required: a collision check, not a secret.",
  },
  {
    id: "owner-webhook-hmac",
    layer: "integrity",
    primitive: "HMAC-SHA256 over timestamp and raw body, 256-bit secret",
    use: "Signs owner notification webhooks so receivers can verify origin and freshness",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/jobs/policy.ts",
      contains: 'createHmac("sha256", secret)',
    },
    migration:
      "None required; owners rotate the secret by replacing the webhook URL.",
  },
  {
    id: "owner-webhook-secret-at-rest",
    layer: "auth",
    primitive: "AES-256-GCM with the 256-bit operator key, owner+chain as AAD",
    use: "Stores owner webhook HMAC secrets encrypted; shown to the owner once",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/jobs/webhook-secret.ts",
      contains: "aes-256-gcm",
    },
    migration:
      "None required; rotating PRIGENFI_AUTH_PROOF_KEY makes stored webhook secrets unreadable, so owners must re-register webhooks.",
  },
  {
    id: "jobs-trigger-secret-compare",
    layer: "auth",
    primitive: "SHA-256 digests compared in constant time",
    use: "Authenticates the cron trigger for the durable job runner (PRIGENFI_JOBS_SECRET or CRON_SECRET)",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/app/api/jobs/run/route.ts",
      contains: "timingSafeEqual(a, b)",
    },
    migration: "None required; the trigger secret is an operator setting.",
  },
  {
    id: "rate-limit-subject-hash",
    layer: "integrity",
    primitive: "SHA-256 of scope + owner address or client IP",
    use: "Pseudonymous key for owner API rate-limit counters, so no raw IP or wallet address is stored",
    owner: "prigenfi",
    status: "quantum-resistant-symmetric",
    harvestNowDecryptLater: false,
    evidence: {
      kind: "repo",
      file: "apps/web/src/lib/agent-accounts/rate-limit.ts",
      contains: 'createHash("sha256")',
    },
    migration:
      "None required. Unsalted, so a known address can be matched to its counter; counters hold no secrets.",
  },
  {
    id: "transport-tls",
    layer: "transport",
    primitive:
      "TLS key exchange (X25519, or hybrid X25519MLKEM768 where negotiated)",
    use: "Browser to app, app to RPC, app to database",
    owner: "host",
    status: "host-dependent",
    harvestNowDecryptLater: true,
    evidence: {
      kind: "external",
      note: "Negotiated by the browser, Node runtime and hosting provider; not configured in this repository.",
    },
    migration:
      "Choose hosts and RPC providers that negotiate hybrid ML-KEM TLS; record the result in the hosted-preview checklist.",
  },
] as const;

export type PostQuantumSummary = {
  reviewedAt: string;
  total: number;
  byStatus: Record<QuantumStatus, number>;
  /** Entries PrigenFi itself controls and that are still quantum-vulnerable. */
  prigenfiActionable: string[];
  /** Vulnerable or undocumented entries controlled by vendors or the base chain. */
  externalDependencies: string[];
  harvestNowDecryptLater: string[];
};

export function summarizePostQuantumReadiness(
  inventory: readonly CryptoInventoryEntry[] = CRYPTO_INVENTORY,
): PostQuantumSummary {
  const byStatus: Record<QuantumStatus, number> = {
    "quantum-vulnerable": 0,
    "quantum-resistant-symmetric": 0,
    "quantum-resistant-lattice": 0,
    "crypto-agile": 0,
    "vendor-undocumented": 0,
    "host-dependent": 0,
  };
  for (const entry of inventory) byStatus[entry.status] += 1;
  const weak = (entry: CryptoInventoryEntry) =>
    entry.status === "quantum-vulnerable" ||
    entry.status === "vendor-undocumented";
  return {
    reviewedAt: CRYPTO_INVENTORY_REVIEWED_AT,
    total: inventory.length,
    byStatus,
    prigenfiActionable: inventory
      .filter((entry) => entry.owner === "prigenfi" && weak(entry))
      .map((entry) => entry.id),
    externalDependencies: inventory
      .filter((entry) => entry.owner !== "prigenfi" && weak(entry))
      .map((entry) => entry.id),
    harvestNowDecryptLater: inventory
      .filter((entry) => entry.harvestNowDecryptLater)
      .map((entry) => entry.id),
  };
}
