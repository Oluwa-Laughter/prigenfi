# Engineering decisions

## 2026-11-07: isolated vault before account abstraction

Use a purpose-built testnet vault around OpenZeppelin SafeERC20 and ReentrancyGuard, with immutable ownership and one execution selector. This is not a custom ERC-4337 core. ERC-4337/7579 integration is deferred until a vetted session module and bundler can be integrated and independently tested. Separate account authority from financial policy when added.

## One frontend and shared authoritative contracts

Next.js hosts marketing, documentation, and wallet dashboard. pnpm workspaces define shared schemas and ABIs, the SDK, Zama integration, local MCP, and a public metadata API. Turborepo orders typechecks and caches the frontend build. Services without justified working functionality are not scaffolded.

## No private backend until authentication and tenancy exist

The metadata API binds loopback and exposes no private user routes. No database is needed for its public constants. MCP proposals are explicitly bounded, ephemeral, simulation-only records in one process, not durable transaction state. PostgreSQL, SIWE/ERC-1271 authentication, tenant scoping and migrations must precede durable private records and remote MCP.

## Narrow ERC-20 policy

Agent permissions are per vault, caller and token, with one recipient, per-operation and UTC-day budget, 24-hour UI expiry (contract maximum 30 days), persistent nonce and pause/revoke controls. Owner reauthorization intentionally resets the token budget. No approvals, arbitrary calldata, native transfers, signatures or swaps. Fee-on-top debit is rejected; fee-on-transfer receipt is not guaranteed. Arbitrary malicious token accounting remains untrusted.

## Current SDKs over legacy examples

Official Zama SDK 3.7.1 and React SDK 3.7.1 use Token/WrappedToken orchestration. Current Hardhat template still contains a deprecated relayer dependency, so it is researched but not copied. No custom FHE Solidity contract is required for wrapper integration. Real FHEVM integration testing remains distinct from ordinary Foundry tests.

MCP uses split official v2.4.0 packages and `serveStdio`, which supports the 2026-07-28 opening. No remote transport is exposed until OAuth validation is implemented.

## Privacy in browser memory

Confidential tools load on demand, use a separate query cache and SDK memory stores, and remount on wallet/chain changes. No analytics or decrypted values in errors. No delegated decryption or operator approval is exposed. Interrupted unshield recovery currently lasts only for the open SDK session; persistent recovery needs a reviewed nonsecret journal.

## Design direction

Midnight #09151e, slate #10212b, mint #8dddbd, pale text #edf4f5 and muted #a9bac3. Refined light mode uses #f5f8f8, white and deep green #176247. Neutral system sans typography, large compact headlines and an explicit wallet → permission → vault diagram describe the product without invented financial statistics. Marketing stays server-rendered; wallet and heavy FHE tools load only where used.

## November 11, 2026: server-side research workspace, not fictitious portfolio balances

Choose a narrow public-market watchlist as the next durable consumer feature. Store only owner-scoped EVM chain/pair addresses (25 max) in a new explicitly migrated Postgres table; derive the dashboard's profile counts, expiring profiles and watched-market records from the existing wallet-authenticated backend. Do not invent agent profits, price candles, synthetic trades or positions to make the dashboard appear active. A research watchlist is not a confidential holdings journal. Retain Fastify as a separate public metadata service; never create a second unsafe identity system for it. A valid connected wallet must match the authenticated cookie before the browser shows private saved account records.

Design uses existing DM Sans/Space Grotesk and the established indigo/lavender/coral palette with a lower, consistent display scale. The hero is shorter; use real records to carry the page instead of oversized typography and placeholder financial stat cards. Navigation uses a fixed destination list in a native dialog, not a new search backend or a fabricated agent assistant.

## 2026-11-12: Give owners control over saved public research

Choose an authenticated, full-list customer experience and self-service research metadata deletion before any automatic investment feature. The existing pair watchlist contains only public identifiers; CSV export stays entirely client-side, requires a matching wallet session and adds no account address or private values. Server-side clear-all requires strict typed confirmation, exact Origin, live SIWE cookie and the same advisory lock used for insert. This avoids CSRF and multi-user deletion; deleting research bookmarks cannot change agent permissions or any wallet or on-chain vault. Distinguish feature-level data portability from full account deletion, which remains future work. Do not activate off-by-default hosted MCP or financial execution as a side effect.

## November 12, 2026: require independent bytecode identity before any confidential route review

Do not infer FHE trade availability from an official protocol-registry address or one public JSON-RPC response. Two separately configured HTTPS RPC providers must agree on current proxy and implementation addresses, bytecode hashes and UUPS UUID within a bounded block spread, and match a separately reviewed historical observation of the SHA-256-pinned official Sepolia registry. Fail closed on disagreements, upgrades or missing RPC data, and never turn a positive code identity into trading permission.

Introduce only a **review-only** smart-account session scope schema until the exact verified venue ABI and audited ERC-4337/7579 account/session module are selected. Explicitly reject untrusted calldata, plaintext FHE amounts, token pairs, or signed-permission claims; a public scope record that exposes `tokenIn/tokenOut` could leak confidential direction. No custom smart account, signer, token custody or no-audit session authority was deployed. See `CONFIDENTIAL_EXECUTION_FOUNDATION.md`.

## November 13, 2026: dynamic ERC-1271 authorization, not static login claims

Treat smart-account signature validity as mutable. An originally valid ERC-1271 SIWE signature must be reverified against the account's current onchain contract state before protected application or hosted MCP research access. To avoid persisting raw reusable authentication credentials, store only per-session AES-256-GCM encrypted SIWE proof under a dedicated secret-manager key, bound to owner, chain and hashed cookie. Preserve ordinary EOA login without retaining signatures but require positive ECDSA address recovery before classifying it as an EOA. On observed invalid contract authorization, atomically revoke stale contract cookies and all associated owner/chain research keys, and bind any new contract-owned MCP key to its issuing live session. Since older tokens lacked lineage, migration 0005 deliberately invalidates all pre-upgrade sessions and hosted keys rather than pretending they were safe. Browser/MCP outage failures deny, never approve. This is an identity and research control, **not** an ERC-7579 financial session policy; verified encrypted settlement, owner-enforced onchain budgets and third-party audit remain mainnet blockers.

## November 27, 2026: assess ERC-7579 self-reports before selecting an account stack

ERC-7579 config functions are untrusted contract output, so PrigenFi assesses them read-only, at one pinned block, with strict ABI decoding and spec-derived negative probes (undefined capabilities must be false, codeless modules must not be installed, an empty signature must not validate). Results distinguish self-reported compatibility from an independently reviewed implementation; the reviewed registry is empty until a stack is selected through a recorded decision, source-to-bytecode reproduction and audit-scope review. Use unmodified OpenZeppelin 5.6.1 `AccountERC7579` as the honest local fixture rather than writing a custom account. The assessor is an operator CLI, not an MCP or HTTP tool, and never yields signing, module installation or session authority.

## November 27, 2026: provisional smart-account base — OpenZeppelin 5.6.1 AccountERC7579Hooked

Build the account prototype on the lockfile-pinned OpenZeppelin `AccountERC7579Hooked` + `SignerECDSA` instead of adding Safe7579/Kernel/Nexus dependencies. OpenZeppelin's v5.4 and v5.6 audit reports list the ERC-7579 account files in scope with no critical/high findings there; these are first-party audits of v5.6.0, not of the pinned 5.6.1 or of PrigenFi's composition, so the selection is provisional. PrigenFi deltas are kept minimal: an ECDSA owner signer and refusal of delegatecall execution. Agent authority comes only from an executor module that the account itself configures: one target, one non-token selector, zero value, single-call mode, at most 7 days and 100 calls, immediate revocation, and an epoch bump on uninstall. Plaintext amount caps are rejected because confidential amounts are encrypted; token-movement selectors, including ERC-7984, are forbidden until Milestone 3 adds an FHE-aware budget and a verified venue registry. Anvil-only; no public deployment without independent review. See `docs/SMART_ACCOUNT_ARCHITECTURE.md`.

## December 5, 2026: crypto-agility before post-quantum claims

Owner authority moves from a single fixed ECDSA key to a rotatable threshold set of ERC-7913 signers (OpenZeppelin 5.6.1 `MultiSignerERC7913`), with ERC-7739 nested signatures for ERC-1271 sign-in, in `PrigenAgileAccountPrototype` (Anvil-only). This lets owners rotate keys, recover by threshold and migrate to a post-quantum verifier later without moving assets. PrigenFi will not ship or claim a post-quantum verifier until a reviewed implementation with acceptable gas exists, and does not describe the product as quantum-safe while Ethereum transactions and Zama attestations remain ECDSA. Every cryptographic primitive is tracked in `CRYPTO_INVENTORY` with a test that fails when product code adds an uninventoried call site. See `docs/POST_QUANTUM_READINESS.md`.

## December 5, 2026: keep OpenZeppelin 5.6.1 after the audited-commit diff review

Keep the lockfile pin at 5.6.1. Across the 40-file account closure, 5.6.0→5.6.1 is byte-identical. The only code change since the audited commit `68e4095` that affects bytecode is an equivalent `ERC7579Utils` slice rewrite, attributed by rebuild and checked by differential fuzzing. This is diff evidence, not an audit, and does not replace independent review before any Sepolia deployment.

## December 5, 2026: pin the account prototypes to EntryPoint v0.8.0

OpenZeppelin 5.6.1 accounts default to EntryPoint v0.9, but only v0.8.0 has an official release artifact that PrigenFi can reproduce from source to the canonical CREATE2 address (`docs/evidence/entrypoint-v0.8.0.json`). Both Anvil-only prototypes override `entryPoint()` to `ERC4337Utils.ENTRYPOINT_V08`, and account tests use the real EntryPoint instead of impersonation. Revisit when a verifiable v0.9 artifact and salt are available. This changes no deployed contract; none exists.

## December 23, 2026: PrigenFi is open source under MIT

The owner chose open source. MIT was selected because every PrigenFi contract already declares it and the owner is the sole author. The licence covers PrigenFi's code only: not its name or logo, not third-party software (`THIRD_PARTY_NOTICES.md`), and not Zama's patents, which need a separate commercial licence from Zama.
