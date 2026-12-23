# Post-quantum readiness

Reviewed 2026-12-23. Machine-readable source of truth: `packages/shared/src/crypto-inventory.ts` (`CRYPTO_INVENTORY`, `summarizePostQuantumReadiness()`), kept aligned with the code by `tests/crypto-inventory.test.ts`.

This is a planning record, not a claim that PrigenFi is quantum-safe. **It is not.** Every Ethereum transaction, every EOA sign-in and Zama's on-chain attestations still use secp256k1 ECDSA, which a cryptographically relevant quantum computer (CRQC) would break.

## Principle: crypto-agility first, post-quantum schemes when they are real

PrigenFi cannot switch Ethereum or Zama to post-quantum cryptography on its own. What it can do now is make sure that every slot it controls can be **migrated without moving assets or redeploying accounts**, and that nothing it builds hard-codes a quantum-vulnerable scheme into long-lived state.

1. Owner authority lives in a rotatable ERC-7913 signer set, not a single fixed ECDSA key (`PrigenAgileAccountPrototype`).
2. Symmetric secrets, tokens and digests use 256-bit sizes (≥128-bit post-Grover margin).
3. Confidential data relies on Zama's lattice-based TFHE and ML-KEM user decryption; the parameter set is recorded per release.
4. Every vendor or base-chain dependency that is still classical is tracked by name, with the action that would retire it.
5. No primitive is called "post-quantum" or "quantum-safe" unless it is lattice-, hash- or code-based with vendor documentation, and the claimed level is recorded.

## Inventory (summary)

| Area                                       | Primitive                        | Status                               | Owner           | Action                                                  |
| ------------------------------------------ | -------------------------------- | ------------------------------------ | --------------- | ------------------------------------------------------- |
| EOA wallet sign-in                         | secp256k1 ECDSA                  | vulnerable                           | wallet/Ethereum | Prefer smart-account sign-in                            |
| Smart-account sign-in                      | ERC-1271 → account's signers     | crypto-agile                         | wallet          | Agile account + ERC-7739 nested signatures              |
| Session tokens, MCP keys, challenge nonces | 256/128-bit CSPRNG + SHA-256     | resistant (symmetric)                | PrigenFi        | Keep ≥256-bit                                           |
| MCP OAuth codes and tokens, PKCE S256      | 256-bit CSPRNG + SHA-256         | resistant (symmetric)                | PrigenFi        | Keep ≥256-bit                                           |
| Authority proofs                           | AES-256-GCM                      | resistant (symmetric)                | PrigenFi        | Rotate key per environment                              |
| Owner webhook signatures and secrets       | HMAC-SHA256; AES-256-GCM at rest | resistant (symmetric)                | PrigenFi        | None; owners rotate by replacing the URL                |
| Cron job trigger                           | SHA-256 + constant-time compare  | resistant (symmetric)                | PrigenFi        | None                                                    |
| v0.1 account owner                         | single ECDSA                     | vulnerable                           | PrigenFi        | Superseded by v0.2 agile account                        |
| v0.2 account owner                         | ERC-7913 threshold signers       | crypto-agile                         | PrigenFi        | Add a reviewed PQ verifier, then `rotateSigner`         |
| Agent proposal signature                   | ML-DSA-65 (FIPS 204)             | resistant (lattice)                  | PrigenFi        | Provenance only; re-review the library at each upgrade  |
| Agent session caller                       | agent EOA tx signature           | vulnerable                           | Ethereum        | Short, narrow sessions; agent smart accounts later      |
| All transactions                           | secp256k1 ECDSA                  | vulnerable                           | Ethereum        | Follow Ethereum's PQ roadmap                            |
| Confidential balances/amounts              | TFHE (lattice)                   | resistant (vendor: NIST level 1)     | Zama            | Record parameter set; harvest-now-decrypt-later applies |
| User decryption delivery                   | ML-KEM-512 (FIPS 203)            | resistant (level 1)                  | Zama            | Prefer ML-KEM-768 if offered                            |
| Encrypted input proofs                     | ZK proof of plaintext knowledge  | vendor-undocumented                  | Zama            | Ask Zama before mainnet                                 |
| KMS/coprocessor attestations               | ECDSA EIP-712 (65-byte)          | vulnerable (forgery, not decryption) | Zama            | Track Zama signer roadmap                               |
| Snapshots, code identity                   | SHA-256, keccak256               | resistant                            | PrigenFi        | —                                                       |
| Proposal idempotency hash                  | SHA-256 (canonical JSON)         | resistant                            | PrigenFi        | —                                                       |
| TLS                                        | X25519 or hybrid X25519MLKEM768  | host-dependent                       | host            | Choose hosts that negotiate hybrid ML-KEM               |

Evidence from installed dependencies (checked by the test): `@fhevm/sdk` 0.13.9 (pulled by Zama SDK 3.9.2 since 2026-12-07; 0.13.2 before) exposes `PublicEncKeyMlKem512` in `kms_lib`, and `recoverSigners()` recovers 65-byte EIP-712 signatures with `recoverTypedDataAddress`.

## Harvest-now-decrypt-later

FHE ciphertexts are stored on-chain forever. If the TFHE parameters were ever broken, historical balances and order amounts would be exposed regardless of later upgrades. TFHE is lattice-based and Zama documents NIST level 1 post-quantum security, which is the lowest NIST category. PrigenFi will record the active parameter set in each release and must never describe confidential history as permanently private.

## Post-quantum agent identity (2026-12-23)

An AI agent's access key is a bearer secret: whoever holds it can act as the agent. An owner can now register the agent's **ML-DSA-65** public key on `/agents`. From then on PrigenFi accepts a proposal from that profile only with a valid signature from the agent's own key.

- **What is signed:** a five-line text that binds the server origin, the profile, the idempotency key and the SHA-256 of the normalized proposal (canonical JSON). A signature cannot be moved to another server, profile, retry key or edited proposal. `agent_proposal_attestation_message` returns the text.
- **Fail closed:** missing, invalid or unexpected signatures are refused before any other handling, including replays. Replacing a key ends the old one at once. Only the signed-in owner can register, replace or remove a key; an access key cannot.
- **Verification only:** no PrigenFi code creates, receives or stores a private key. The browser refuses to send one, and so does the server. Agents create keys with OpenSSL 3.5 or later (`prigenfi-quantum-safe-agent` skill).
- **Audit:** the signed text, signature and key reference are stored in an append-only table (migration 0011), so any proposal can be re-verified later.
- **What it is not:** never a wallet signature, owner agreement, permission or execution. Owner sign-in and transactions are still ECDSA.

Library: `@noble/post-quantum` **0.7.1**, pinned. It has **no independent third-party audit**. Its documented caveat, that signing is not constant-time, does not apply because PrigenFi only verifies public data. 0.8.1 was a day old at the time of this work and was not adopted. The pinned Node 22 runtime has no native ML-DSA; move to the native implementation when the runtime offers it.

Evidence: all 15 pure ML-DSA-65 cases of NIST's ACVP `ML-DSA-sigVer-FIPS204` set (3 valid, 12 invalid) give the expected result (`tests/agent-provenance.test.ts`); live HTTP tests with real SIWE sessions and MCP clients cover a stolen access key, a thief's own key, tampering, key replacement and two-owner isolation (`pnpm test:proposals`). **Not tested:** a signature made by the OpenSSL command line, which this environment does not have in version 3.5.

## The crypto-agile account (v0.2 prototype)

`contracts/src/accounts/PrigenAgileAccountPrototype.sol` — OpenZeppelin 5.6.1 `AccountERC7579Hooked` + `MultiSignerERC7913` + `ERC7739`. Anvil-only, unaudited.

- **Signers:** 20-byte signers are EOAs/ERC-1271 contracts. Longer signers are `verifier || key`, checked by a stateless ERC-7913 verifier. OpenZeppelin ships P-256, WebAuthn (passkeys) and RSA verifiers today. A post-quantum verifier slots in the same way.
- **Rotation and migration:** `rotateSigner(old, new)` atomically swaps a key, for example from an ECDSA key to a P-256 passkey, and later to a post-quantum key, with the same account address and assets. A failed rotation leaves the set unchanged.
- **Recovery:** threshold sets (for example 2-of-3: hardware wallet, passkey, recovery key). Removing signers or setting the threshold so it can no longer be reached is refused; the last signer can never be removed.
- **Sign-in:** ERC-1271 accepts only ERC-7739 nested signatures by the signer set, so a signature for one account cannot be replayed on another account that shares a key; raw-hash signatures are refused.
- **Safety deltas:** delegatecall refused; signer management only through an owner-validated UserOperation or self-call; unsafe signers rejected (zero address, every precompile up to `0xffff` including identity `0x04` and P-256 `0x100`, the account itself); at most 16 signers.
- **Tests:** `contracts/test/PrigenAgileAccountPrototype.t.sol`, 14 tests including a 512-run fuzz test. Six deliberate mutations (no precompile check, no self check, no cap, no ERC-7739, delegatecall allowed, unguarded rotation) each make the suite fail. Slither: 0 findings.

What it does **not** do: there is no post-quantum verifier yet. On-chain ML-DSA, FN-DSA (Falcon) or SLH-DSA verification is not provided by OpenZeppelin 5.6.1. Pure-Solidity implementations would be expensive and need independent review. Ethereum's post-quantum work is evaluating a precompile and native account abstraction for this. PrigenFi will add a verifier only when a reviewed implementation exists and gas makes it usable.

## External roadmap to track

- NIST finalized FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA) in August 2024.
- Ethereum: a dedicated Ethereum Foundation post-quantum team since January 2026. Public planning targets post-quantum L1 security around 2029, with migration through account abstraction and a signature-verification precompile. Timelines are non-binding.
- Zama: TFHE described as post-quantum (NIST level 1); ML-KEM used for user decryption; no published post-quantum position found for input proofs or KMS/coprocessor signatures.

Review this document and the inventory at every Zama SDK, OpenZeppelin or Ethereum hard-fork upgrade.
