# Build status — 2026-11-07

First engineering slice, initialized from an empty GitHub repository. This status distinguishes implementation from verified external integration.

## Implemented

- Reproducible pnpm workspace and exact dependency pins; TypeScript, Biome, Prettier, Turborepo and CI configuration.
- Solidity isolated vault, factory and local faucet, using OpenZeppelin safety utilities. User owns withdrawal/policy authority. Agent scope includes token, recipient, fixed transfer selector, per-operation/daily cap, expiry, pause/revoke and persistent nonces.
- Shared generated ABI/bytecode and immutable-aware deployed runtime verification; exact bigint amounts and supported-chain validation.
- SDK fixed-block policy/portfolio reads, independent eth_call simulation, configured agent event reads and bounded ephemeral idempotent proposals.
- Ten local official MCP v2.4.0 tools with strict schemas; external MCP client tests including a real local vault proposal.
- Next.js routes `/`, `/dashboard`, `/docs`, dark/light styling, injected-wallet connect, vault create/load/fund, permission authorize/revoke/pause/resume, mock proposal simulation, agent-wallet transfer, owner withdrawal and real receipt display.
- On-demand official Zama SDK/React SDK 3.7.1 tools for mock faucet, shield, explicit decryption, confidential transfer, unshield and in-session unshield recovery. Private stores/caches stay in memory and are isolated by account/network.
- Loopback Fastify public metadata/health/readiness API, rate limit and redacted logging. No private backend state or database.
- Threat model, entry-point/specification review, engineering skill provenance, architecture and development guides.

## Verification evidence

- `pnpm install` and `pnpm install --frozen-lockfile` both succeeded; the committed lockfile reproduces dependency resolution.
- `pnpm typecheck` passed all six workspaces and scripts/tests.
- `pnpm lint` passed after fixing unsupported ARIA use and enabling Tailwind parser syntax.
- `pnpm build` passed production routes `/`, `/dashboard`, `/docs`.
- Foundry: 13 passing tests, including two fuzz properties with 512 runs each, adversarial callback/false-return/fee-on-top tests and a stateful invariant with 128 runs / 8192 calls. No skipped contract tests.
- TypeScript/API/MCP/SDK/Zama guards: 22 tests passed with LOCAL_INTEGRATION=1; no skipped tests. This includes runtime-identity rejection, RPC-chain mismatch, consent denial and actual MCP simulation/proposal checks.
- Playwright: all three production-browser tests passed using installed Chromium with CI=true and LOCAL_INTEGRATION=1. Desktop 1440px and mobile 390px, actual Anvil owner authorization/pause/resume/revoke, wallet disconnect, overflow, keyboard skip focus, theme color regression and zero page errors. Seven screenshots are in docs/evidence. A stale locally running server caused an intermediate failure after rebuilding; restarting it resolved missing assets. The contrast assertion now waits for the intentional theme transition.
- Real Sepolia read-only verification at block 12083183 confirmed wrapper/underlying code, addresses, six-decimal units and rate 1 for both cUSDCMock/cUSDTMock; see `evidence/zama-registry.json`.
- Slither 0.11.6 direct native-solc analysis passed the explicit triage gate: AgentVault two low timestamp findings, factory import the same two, local MockUSD zero. All 102 detectors enabled; no incomplete parser warnings on authoritative direct-solc runs. Foundry-export analysis initially had reference warnings and is not used as clean evidence.
- Final typecheck, lint, Prettier check, Solidity formatting and production build passed. Gitleaks 8.30.1 scanned staged repository files with no leaks. GitHub Actions run [42368330390](https://github.com/Oluwa-Laughter/prigenfi/actions/runs/42368330390) passed both verify and security jobs for implementation commit 0dbf583bd575405c9e95621ae117cd87ceb7bcaf. All configured checks passed; none was skipped or disabled. See evidence/ci-initial.json.

## Deployment and external verification

Only local Anvil chain 31337 deployments. Environment-specific public addresses are in ignored `.local/deployment.json`. No PrigenFi Sepolia or mainnet deployments; no production keys or funds.

Zama confidential write/decrypt lifecycle is NOT verified. Exact blocker: no founder-provisioned, limited-faucet-funded dedicated PrigenFi Sepolia wallet is available in this session. SDK compilation and public registry verification are not evidence of shield/transfer/decryption success.

## Incomplete or intentionally unavailable

ERC-4337/7579 account/session integration; private API sessions and wallet association; PostgreSQL migrations/tenant persistence; remote MCP HTTP/OAuth; durable proposal/transaction state; reorg-safe indexer/finality; autonomous runtime/market data/strategies; genuine swap/trading venue; confidential agent spending/delegation; durable unshield recovery; Base/Arbitrum deployment/confidentiality.

No fabricated market prices, portfolio balances, PnL, TVL, yields or trading history. Screenshots of a connected local test wallet show explicitly local fixture tokens and real local receipts, never decrypted confidential balances.

## Git delivery

Implementation commit `0dbf583bd575405c9e95621ae117cd87ceb7bcaf` was pushed directly to main. The first push was rejected for missing GitHub workflow scope; the founder approved the authorization refresh and the retry succeeded. No permission workaround or omitted workflow was used. The documentation checkpoint follows this implementation commit.

## Final concurrency hardening

A final review found that simultaneous proposal simulations could all pass the pre-await capacity check. The regression reproduced 101 accepted records against the documented maximum of 100. A second capacity check now runs immediately before insertion. The concurrency regression passes; it changes no on-chain authority or execution behavior. Follow-up commit `24f25a6ba0d8aefbe07678c93650c67a17fec5f4` passed both verify and security jobs in [run 42369083979](https://github.com/Oluwa-Laughter/prigenfi/actions/runs/42369083979), with all 22 TypeScript tests and three browser tests enabled. See evidence/ci-capacity-fix.json. The earlier documentation checkpoint `420482dec32237dce924688f58c267a719d2ee8e` also passed CI in run 42368503336. No known failing or skipped required check remains.

## Consumer experience refresh — November 8, 2026

- Replaced the narrow, protocol-led marketing page with a full-width agent finance presentation focused on market selection, constrained capital, privacy and user oversight. Preserved the existing mark; removed GitHub from the footer; retained developer docs at a separate route rather than making them a consumer CTA.
- Added a real interactive **agent-mandate draft composer** to the workspace for market, asset pair, capital boundary and instruction. Copy and preview function locally. **This does not issue MCP trading commands, grant permission, or execute a trade**.
- Product-facing confidentiality controls display **cUSD** and **cUSDT** as accessible names; their underlying technical testnet wrapper addresses and symbols remain unchanged. Sepolia assets are explicitly labeled unbacked test assets, and confidential swaps are still unavailable.
- Clarified that the existing vault is a restricted public ERC-20 transfer vault, not an autonomous trading protocol, and kept its owner controls, transfers, local faucets, simulation and Zama wallet SDK operations unchanged.
- Local validation: Prettier, Biome lint, workspace TypeScript, and Next.js production build passed. Foundry 13 tests passed. Vitest 19 passed with 3 intentionally skipped without LOCAL_INTEGRATION=1. Chromium browser suite passed 3 tests at 1440 and 390 pixels, including an actual Anvil vault lifecycle and the mandate preview. Updated browser screenshot evidence is stored under docs/evidence. No live Sepolia signed confidential operation or venue trade was exercised.
- GitHub CI for the final refresh commit must be checked separately after push; do not treat local passing tests as deployed availability.

## Multi-page Ethereum market expansion — November 8, 2026

- Reorganized Next.js routes into independent marketing and workspace shells. Added real route-level navigation and mobile drawer for Overview, Ethereum Markets, My Agents, Strategies, Portfolio, Activity, Capital & Permissions, and Safety & Settings. Public docs remain a developer route.
- Replaced the dominant green palette with ink indigo/lavender/coral/blue, distinctive typography and a responsive editorial marketing page. Preserved the brand mark. Interactive market-mode illustration is explicitly conceptual, with reduced-motion support.
- Implemented public Ethereum DEX Screener pair-search API proxy with strict query validation, chain filtering, output sanitization, fixed upstream host, bounded records, caching and source disclosure. User-triggered category presets cover spot, meme, DeFi and stablecoin research. This does not enable private trade execution.
- Implemented actual-data 24h volume bar charts and pool-liquidity donut charts from public returned market pairs. Empty/loading/error states are accurate; no invented market data. Analytics calculation for finalized closed agent trades and conditional win/loss/PnL charts has been added, with tests, but no authenticated settlement indexer exists yet, so user performance remains unavailable rather than fabricated.
- Expanded agent mandate research categories to meme coins, DEX spot, lending, staking/liquidity, stablecoins and perps; strategy templates prefill the mandate safely. Mandates can be copied and previewed, but do not register agents, fund wallets or send trades.
- Moved existing working owner wallet vault controls to `/vault`, the confidential wallet tools to `/portfolio`, and added read-only verified testnet vault event inspection under `/activity`.
- All existing smart-contract boundaries remain intact. No mainnet or public Sepolia financial deployment was performed; Zama end-to-end writes and confidential swaps are still not independently verified.
- Verification: TypeScript, lint and production Next.js build passed with eleven routes and a market API. Foundry 13 tests passed. Local Vitest 24 tests passed with 3 skipped without Anvil (new performance tests included). Browser tests passed at 1440px and 390px and against local Anvil; the market responses in browser tests are explicitly fixtures. Final post-push GitHub CI must be checked separately.

## Confidential-first + compact-screen engineering — November 8, 2026

- Rebalanced product story toward all Ethereum market strategies and mandatory confidentiality for any future trade. Emerging/meme-token research is one optional segment; portfolio-wide user instructions are the default. The user instruction remains a browser-only, copyable draft, not an LLM or autonomous trading session.
- Extended official Zama Sepolia wallet wrapper registry from two to seven: cUSDC, cUSDT, cZAMA, cWETH, cBRON, cXAUt and ctGBP. The UI is scrollable on small screens. cZAMA's test underlying is distinct from the real ZAMA token. Runtime SDK paths verify underlying tokens, rates, decimals and code.
- Added shared typed confidential-only mandate validation and explicit fail-closed execution readiness. Two new read-only local MCP tools (`confidential_capabilities_get`, `confidential_route_check`) reveal supported test assets and block unsupported private trading, without decrypting or transmitting user balance data or invoking public swaps.
- Added `/privacy` workspace route, real policy status, test asset coverage, confidentiality disclosures and the remaining execution blockers. Refined top-level marketing to present all-round market scope rather than meme-first positioning.
- All seven testnet wrappers and underlying contracts passed **read-only Sepolia verification** of code, decimals and conversion `rate` at block **12089561**, with details in `docs/evidence/zama-registry.json`. This is not evidence of an FHE swap, confidential wallet write, real trading venue or deployed PrigenFi agent engine.
- Local results: 30 Vitest tests with Anvil integration enabled, 13 Foundry tests, and 8 Playwright tests including actual local wallet authorization/pause/revoke and viewport no-overflow checks at 320, 360, 390, 430, 768, 1024 and 1440px. Five new responsive tests check all workspace routes. Browser market data is a labeled fixture; production data is a public API feed. Production build, lint and TypeScript checks passed. After pushing, verify fresh GitHub CI separately.

## Typed agent plan boundary — November 8, 2026

- Introduced a strict multi-step research-plan schema and local read-only MCP evaluator checking market scope, supported confidential wrappers, expiry, capital allocation, slippage and private-only rules. No execution, amount disclosure, ciphertext permissions or signing are enabled. No user instructions or token addresses are echoed by the evaluator.
- Added negative and positive tests, including an external MCP tool exercise. Post-commit GitHub CI evidence must be checked before claiming tests passed.

## Verified Zama confidential swap proxy — November 8, 2026

- Preserved Zama's official `testnet.json` and `manifest.json` byte-for-byte and proved SHA-256 integrity. Added deterministic `pnpm verify:swap:source` as a CI step. Source commit `93283992cc39442fa9019c1474ef69331429e71a`, registry hash `68be316c990789ebcf33276392e8780d5ce6e04a31c8f7f7b9fbefceb58d93b5`.
- Added `pnpm verify:swap` to inspect the official ConfidentialSwap Sepolia proxy. At block 12091125, live JSON-RPC confirmed proxy bytecode, a nonempty ERC-1967 UUPS implementation at `0x93FA553AFd73952105450264620eA08aBa7B52d5`, and a valid UUPS `proxiableUUID()`. See `docs/evidence/confidential-swap-sepolia.json` for code hashes and source binding. **This is a read-only infrastructure proof, not private trade availability.**
- Added a cached, fixed-provider `GET /api/confidential-venue` and an informative responsive status/readiness panel in the `/privacy` workspace route. It fails closed when the RPC is unavailable. No signing, decryption, agent execution, quote or swap is exposed.
- Added seven unit tests for registry integrity, UUPS presence, wrong-chain, no code, missing/invalid implementation and UUPS failure. Browser tests now assert the new status with explicit API fixtures, preserving no-overflow checks from 320px to desktop.
- Final local tests: **46/46 Vitest** with fresh Anvil deployment, **13/13 Foundry**, and **8/8 Playwright** (desktop, mobile, wallet lifecycle and five responsive viewport checks) passed. Biome lint, workspace TypeScript, Prettier and Next.js production build also passed. The real read-only `/api/confidential-venue` request independently confirmed the official proxy and UUPS code at block 12091158, returning `executionAllowed:false` as designed. Post-push GitHub CI remains to be verified.

## CI security triage for official registry — November 8, 2026

- First GitHub verification run for the on-chain swap milestone reached the browser suite successfully; Gitleaks flagged 46 public token-address fields in the official SHA-256-verified registry snapshot. All were individually checked to be fields `underlying_token` / `underlying_token_address` holding public EVM addresses, not signing credentials.
- Added 46 fixed historical commit/path/rule/line fingerprints to `.gitleaksignore`, with the public provenance and exact SHA described in `docs/SECURITY_SCANNER_REVIEW.md`. This is not a blanket or rule-wide exception. Gitleaks remains mandatory and scans all new commits. Final post-triage GitHub CI must be rechecked after pushing the fix.

## User-first product navigation, no screenshots — November 8, 2026

- Clarified **privacy-preserving agent-native DeFi across eligible EVM chains** as the product mission. RFQ, UUPS and proxy inspection remain possible engineering integration mechanisms, never customer tasks. On-screen contract deployment was removed; local contract deployment remains a developer-only script for tests.
- The dashboard gets a responsive desktop collapsible sidebar, mobile open/close drawer with Escape handling and improved link labels. Favicon mirrors the existing PrigenFi three-bar brand mark; it is an SVG so no raster assets are needed.
- User-facing privacy page no longer shows the raw RFQ/deployment diagnostics; technical verification stays available to engineers in the read-only API and source/evidence docs. No fabricated market returns, prices or user holdings added.
- Removed all Playwright screenshot calls, disabled screenshot/video/trace capture and deleted tracked PNG evidence from the working tree. Browser assertions remain in place; history may retain old blobs, but no new screenshot files will be generated or committed. Git ignore excludes future evidence images.
- Added focused READMEs for the web, shared policy, SDK, Zama adapter, local MCP, API and contract sandbox. Final test and CI status must be verified after pushing.

## Real EVM market research and safer agent MCP — November 9, 2026

- Added one bounded provider adapter for public Ethereum, Base, Arbitrum, Optimism, Polygon and BNB Chain research, shared by the dashboard and local MCP. It validates source records, chain identity and token addresses and never invents quotes, prices, liquidity, wins or user portfolios. A contract-address search queries the real chain-scoped API; a symbol search is explicitly a provider-limited global search.
- Manually called the live API with published USDC token contract addresses: **17 actual Ethereum pools and 23 actual Base pools** were returned at the observation time. These are **public market results only**, not evidence of private execution or profitability. No captured screenshots or real user-sensitive data were saved.
- Added `market_search`, `market_pair_lookup`, `agent_market_research_check`, and the `interpret_private_defi_goal` host-facing MCP prompt. Agent intent checks enforce caller-declared network/market/expiry boundaries and limited public token search terms; cannot authenticate the caller or authorize trades. Local Anvil simulated transfer tools are conditionally exposed only to configured chain 31337 and now have clearly dev-only names.
- The user instruction page now starts without fabricated capital or prefilled user instructions; users explicitly supply their own goal and choose EVM market scope. All private execution remains blocked while smart-account and FHE venue integration is unverified.
- Source-code checks and CI post-push verification are recorded separately when complete; local test fixture values are isolated to automated tests and are never served to real users.

### Final verified results for the November 9 market/agent milestone

- **57/57 Vitest tests passed** with actual local Anvil integration. This includes MCP external-client discovery, host interpretation prompt, independent research-policy checks, and real local vault test policy reads/simulations (developer-only).
- **13/13 Foundry tests passed**, including access controls, replay/nonce denial, fuzzing and capital-boundary invariants. These are test vault properties, not verified FHE swap security.
- **8/8 Playwright tests passed** across desktop/mobile routes and local wallet lifecycle with test API fixtures kept strictly inside test code. Screenshot/video/trace capture remains disabled; zero PNGs were produced under docs/evidence.
- Workspace typechecking, Biome, Prettier, Next.js production build and Zama official registry source integrity all passed.
- A separate live external MCP client called `market_search` for a published Base USDC contract: **23 real DEX Screener pools**, source/time metadata present, `privateTradingAvailable:false`. Separately the shared provider returned 17 Ethereum/23 Base USDC pools in live read-only observations. No financial transaction, user balance or wallet signature was involved.
- Actual autonomous private trading **remains disabled**; no EVM mainnet confidential swap or multi-chain FHE execution has been proven. GitHub Actions CI to be rechecked after this commit.

## Agent connection & developer MCP onboarding — November 9, 2026

- Added the **default research-only stdio entry** at `services/mcp-server/src/research-stdio.ts` and made `pnpm mcp` run it. This cannot instantiate a vault client even if `VAULT_ADDRESS`, `TOKEN_ADDRESS`, `AGENT_ADDRESS` and `CHAIN_ID` are inherited. Explicit local Anvil developer simulations remain available only via `pnpm mcp:dev` with chain 31337 and locally configured identities. The default server presents 8 read-only public market/policy/availability tools plus the `interpret_private_defi_goal` host prompt.
- Added `pnpm agent:connect --check` to independently spawn a real MCP client/server over stdio, discover the expected 8 tools and host-facing prompt, and check execution remains unavailable. The doctor explicitly distinguishes a **local handshake** from a registered host, signed wallet session or live trading authorization.
- Added `pnpm agent:connect --print codex|claude` to generate correct absolute local Node/tsx entry-point config and `--write` to create ignored nonsecret templates under `.local/agent-connection/` without overwriting host settings. The installed Codex host on the builder workstation was explicitly registered with the research-only server and verified via Codex MCP configuration inspection; an active agent session was not claimed.
- Added workspace `/agents/connect` with real setup instructions, copy controls, Codex/Claude selection and honest host-vs-wallet connection disclosures. Reworked `/docs` for developers; updated root/package READMEs, architecture, MCP and next-step guidance. Consumer-facing MCP wrapper metadata uses `cUSDC`, `cUSDT`, `cZAMA` labels and `testOnly:true` instead of contract suffixes.
- Local: **60/60 Vitest (including real Anvil SDK/MCP integration)**, **13/13 Foundry**, **8/8 Playwright** including small screens and the new connection guide; production Next.js build, TypeScript, Biome and Prettier passed. The test-only fixture data stays in test files; **no screenshots, videos, trades, financial gain or user wallet permissions** were created by this milestone.
- Private autonomous trading, hosted OAuth sessions, signed smart-account permissions and encrypted settlements are **not** yet integrated. Final GitHub CI outcome is checked after pushing; do not assume local passing tests proves deployment or a functioning remote agent session.

## Wallet-authenticated agent research registry — November 11, 2026

- Introduced dedicated Postgres migration, fixed-origin EIP-4361 challenge/verification with a durable used-nonce replay boundary and per-address issuance rate limits, short-lived HttpOnly sessions and viem EOA/ERC-1271 smart wallet signature checking. Added owner-scoped `GET/POST/DELETE` research profile endpoints with bounded host, networks, markets and expiry, plus revocation. Profiles cannot authorize investment or agent spending.
- The `/agents` workspace now exposes actual wallet sign-in, server-backed profile create/list/revoke, and honest unavailable/empty states. It displays no fake agents, trading gains or private balances and does not ask users to deploy a smart contract. The local-only `LocalAuth1271` fixture is solely for signed-account integration tests.
- Local integration exercised **real Anvil EOA and ERC-1271 signatures against a disposable PostgreSQL 16 instance**, verified nonce replay denial, origin mismatch, independent wallet identity, profile owner isolation, revocation and logout. No Zama transfer, mainnet call or financial transaction occurred. CI now provisions its own isolated Postgres container and runs this test against the Next.js production server.
- The account service on any actual hosted PrigenFi deployment remains **unconfigured/disabled** until the operator supplies the dedicated Postgres URL, exact HTTPS app origin, verified Sepolia RPC and applies the migrations. Local tests do not imply that a hosted agent can trade privately. Final full suite and GitHub Actions outcomes are recorded after completion.

### Final local verification — wallet identity and research profiles

- **63/63 Vitest cases passed** with local Anvil integrations enabled; **13/13 Foundry tests**, **8/8 Playwright browser tests** across desktop and compact screens; lint, typecheck, formatter, Zama source SHA-256 and Next.js production build passed. No screenshot captures were produced.
- The production Next.js HTTP API was exercised against an isolated PostgreSQL 16 database using two separate unlocked Anvil EOAs and a newly deployed **Anvil-only ERC-1271 test helper**. Verified valid sessions, invalid signer rejection, atomic replay protection, cross-wallet read/revoke isolation, sign-out, strict Origin checks and denied mainnet auth.
- Concurrent challenges and 23 simultaneous agent-profile creations were tested: **per-address challenge rate limiting and 20-active-profile cap held under concurrency** after serializing writes with PostgreSQL advisory transaction locks. Consumed nonce records are marked used and retained temporarily so successful sign-ins do not reset issuance limits.
- Profile records contain no trading authority, no wallet seeds, no private instructions or fabricated performance. Live private execution remains blocked. Hosted functionality requires the operator to configure a dedicated Postgres instance and production origin/RPC before use; no production database was modified by the tests.

## Authenticated profile-scoped remote MCP — November 11, 2026

- Added an opt-in (OFF by default) official Streamable HTTP endpoint `/api/mcp`, with four read-only, network-and-market-scoped tools and a host-facing interpretation prompt. Authenticated user-issued access keys are shown once; only hashes are stored in new Postgres migration `0002_agent_mcp_keys.sql`. Issuance is capped at five/hour/profile; keys expire in 24h or earlier with the parent profile, rotate/revoke on demand, and enforce an atomic 30-calls/minute budget on every HTTP request. Disallowed chains/categories never reach public providers.
- `/agents` can now reveal a one-time connection token and the Codex remote MCP host registration command when an operator has enabled the server-only preview flag, without replacing the previously connected local Codex stdio MCP or disclosing credentials to the AI host's prompts. Tokens, wallet balances and user goals are never persisted to screenshots or docs.
- The official MCP SDK client completed a **real HTTP initialize/list/call/prompt handshake** against the production Next.js server with disposable local Anvil/Postgres. It verified scope rejection, invalid bearer/origin, rotation, revocation, profile revocation and no trading tools. This is a non-OAuth developer preview; hosted accounts remain disabled until intentionally configured.
- Fixed CI Playwright installation to avoid the runner's transient `--with-deps` apt/DNS failure; full GitHub Actions outcome to be confirmed after pushing.

### Final local results for wallet-scoped remote MCP

- **63/63 Vitest tests**, **13/13 Foundry**, **8/8 Playwright** passed; Next.js production build, TypeScript, Biome, Prettier and pinned Zama source SHA-256 passed.
- A real official MCP SDK client negotiated Streamable HTTP with the locally built production Next.js endpoint, verified profile-scoped network/market restrictions and the host-facing prompt, then verified key replacement, key/profile revocation and the atomic 30-requests/minute throttle. All tests used a disposable Anvil and PostgreSQL 16 instance; no user wallet, live trading venue or financial transfer was touched.
- The previous GitHub Actions failure was at `playwright install --with-deps chromium`, which called Ubuntu apt mirrors that failed DNS resolution, **not** a code assertion. CI now downloads Playwright's pinned Chromium directly and runs the same browser tests; GitHub completion still requires separate confirmation.
- No browser screenshots, synthetic positions, profits, trade claims or real user tokens were generated. The remote service remains disabled by default and is not OAuth 2.1 or production-ready wallet delegation.

## Market-integrity, official agent skills and standalone UUPS governance — November 11, 2026

- Added deterministic, source-bound pool integrity screening across web `/markets` and local/remote MCP tools (9 local tools and 5 wallet-scoped remote tools). Independent validation rejects missing/stale/suspicious source fields, mismatched address search results and over-1MiB provider responses; market indicators never become profit predictions or financial execution rights. Public token metadata is sanitized but remains untrusted. `tests/market-integrity.test.ts` adds six adversarial cases, including no data, high volume-to-liquidity, volatile young pools and injection-like provider token text.
- Built the separate `AgentSafetyPolicy` OpenZeppelin 5.6.1 UUPS public research-policy reference with ERC-7201 storage, owner-only initialization, 48h codehash-pinned delayed upgrades, 7-day deadline, cancel and ownership-transfer reset. Eight dedicated Foundry tests prove upgrade authorization, incompatible target rejection and storage preservation. It cannot hold capital or permit execution and is not part of the immutable `AgentVault` factory. No public deployment made.
- Installed and checksum-verified three official OpenZeppelin skills (`develop-secure-contracts`, `upgrade-solidity-contracts`, `setup-solidity-contracts`) from pinned upstream revision `584262af9eed516bdb1d2d897246502218e3917a` into local user-level Codex skill directory, preserving source AGPL license; no vendor skill code or unreviewed scripts committed. Added the Agent Skills-standard instruction-only `prigenfi-market-diligence` workflow based on real MCP tools. Existing Zama/front-end/property testing project skills remain intact.
- **Full local results:** 69/69 Vitest application, SDK and MCP tests; 21/21 Foundry tests (including eight new UUPS governance tests); 8/8 Playwright desktop/mobile tests; TypeScript, lint, Prettier, production Next.js build, official Zama registry digest and contract artifact checks passed. The live local MCP doctor confirmed **9** consumer tools including `market_integrity_assess`, with financial execution disabled. The wallet-scoped remote MCP tool catalog is extended to **5** read-only tools, with an out-of-scope market-integrity call regression included for the CI PostgreSQL/Anvil test. New GitHub CI outcome is checked after pushing. No public-chain transaction, fabricated return or screenshot created.

### Clean Solidity artifact generation correction — November 11, 2026

The first GitHub verification after this milestone identified a bytecode metadata mismatch generated by a **fresh** Solidity compilation with the newly pinned upgradeable OpenZeppelin dependency. A previously cached local Foundry artifact had concealed the metadata change. The canonical `pnpm contracts:build` workflow now cleans old Foundry outputs before compiling, and the three checked-in generated ABI/bytecode modules are regenerated from this clean build. No Solidity runtime logic was modified by this correction. Production execution remains disabled.

### Remote MCP integration test catalog consistency

The next GitHub verification passed clean artifact generation, the production build and the full EOA/ERC-1271 wallet integration, then surfaced one stale test expectation for the old four-tool remote MCP catalog. The new authenticated endpoint correctly exposes **five** read-only tools. `scripts/verify-profile-mcp.ts` now expects the added `research_market_integrity_check` while retaining the owner-scope denial regression. This is a test catalog correction, not a relaxation of access controls or authorization checks.

## November 11, 2026 — pause-only guardian hardening

Added a separate emergency guardian to the non-custodial UUPS research policy; the guardian can only pause research screening. The owner alone can resume, replace the guardian or change governance. Ownership transfer clears the guardian. ERC-7201 storage is append-only; upgrade tests preserve the guardian assignment. No funds, signing, agent execution, or public deployments were enabled. See `docs/SECURITY_AND_UPGRADES.md`.

## November 11, 2026 — shared vault token budget across multiple agents

Introduced an on-chain, fail-closed, **aggregate daily outflow cap per token across all agents** in the immutable testnet-only `AgentVault`, keeping exact uint128 token base units, nonce and existing per-agent/recipient scopes. Cap changes preserve usage for the current UTC day, so agent reauthorization and switching agents cannot reset the shared budget. Zero disables that token's agent transfers. Updated fixed-block SDK policy reads/simulation, generated contract artifacts, owner vault UI, isolated Anvil deployment and contract/browser tests. Removed prefilled financial amounts in the vault owner controls. This is a public-token development control, not encrypted trading or a mainnet capital policy. Existing older vault bytecode is not automatically upgraded. See `docs/SECURITY_AND_UPGRADES.md`.

### Verification for aggregate-budget milestone (local)

- Foundry: **27/27** contract tests, including two-agent aggregate exhaustion, adversarial transfer rollback, fuzz constraints and 128 invariant runs / 8192 calls. `forge fmt --check` passed.
- Vitest with a freshly deployed disposable Anvil vault and `LOCAL_INTEGRATION=1`: **72/72**, no skipped tests. The SDK verified the regenerated vault bytecode.
- Chromium Playwright against the rebuilt production app and the freshly redeployed local vault: **8/8**; exercised owner-set shared cap 0 → blocked simulation → restored cap → passing simulation. DOM/layout tests use explicitly synthetic market data only inside isolated browser fixtures; no fake market responses in app code.
- Workspace TypeScript typechecks, Biome lint, Prettier formatting and Next production build passed.
- `python3 scripts/security-scan.py`: 102 Slither detectors across the three scanned development contracts; **only two previously triaged low-severity timestamp findings** for `AgentVault` and its factory import, zero for `MockUSD`. No untriaged findings in the scan's current policy. This is not a comprehensive audit of `AgentSafetyPolicy` or the entire app.
- **No public deployment, private swap, mainnet authorization, or user-funded transaction was performed.** GitHub CI for this commit must be independently verified after push.

## November 11, 2026 — hosted MCP and crypto-only product scope

- Redesigned the workspace sidebar footer into a compact agent-research CTA, removing the repetitive testnet/protection copy and public-website localhost link. Added responsive layout/keyboard targets.
- Rebuilt `/agents/connect` as **hosted-first**, with actual operator-configured public and wallet-scoped MCP URLs, Codex/Claude/other host setup, no false live status, and a secondary maintainer-only local stdio guide. `/docs` and `/agents` now lead with no-clone onboarding.
- Added optional no-login public read-only Streamable HTTP MCP at `/api/mcp/public` with five explicit research-only tools, global Postgres-backed 60-exchange/minute quota and an independent default-OFF `PRIGENFI_PUBLIC_MCP_ENABLED` switch. The separate existing owner-scoped bearer MCP is unchanged. Added endpoint discovery with no secrets at `/api/mcp/connect`.
- Published three SKILL.md instruction-only agent skills and `/skills/index.json` for direct download without source checkout. No signing, trading, agent execution, synthetic markets or balance decryption is exposed.
- Narrowed the **active** confidential token allowlist, wallet tab UI, market/planning validation and MCP capability metadata to **cUSDC, cUSDT, cZAMA and cWETH**, all unbacked Sepolia test wrappers. Preserved historical external verification evidence for the broader seven-wrapper reference registry without treating those other wrappers as current product assets.
- Real remote MCP availability still requires **operator provisioning, migrations and explicit enablement**. Do not claim that a code commit proves the deployed server is live or audited.

### Local verification — hosted research and crypto-only catalog

- **75/75 Vitest checks passed** with `LOCAL_INTEGRATION=1` against a freshly redeployed disposable Anvil vault, including rejected historical wrappers and SDK/stdio MCP integration; no skipped unit checks.
- **8/8 Chromium browser tests passed** against a production Next build, including the redesigned sidebar, hosted MCP/skills UX, four-asset privacy catalog, owner vault controls and responsive widths from 320px to desktop. No screenshots, traces or videos generated.
- Real HTTP integration on disposable localhost Postgres/Anvil: `pnpm test:agent-accounts` and `pnpm test:profile-mcp` both passed SIWE EOA/ERC-1271, owner profile isolation, revocation, scope denial, both scoped and public MCP handshakes, read-only public tool enumeration, confidential asset filtering and concurrent **60 accepted / 9 denied** public-quota check (plus HTTP 429).
- TypeScript typechecks across all workspaces, Biome lint, Prettier formatting, Next.js production build and existing Foundry test suite passed. The pinned official Zama registry source SHA-256 verification passed; all off-chain execution gates remain blocked.
- Static scan `scripts/security-scan.py` passed its configured triage: only the existing two low-severity time-based findings for vault and factory, zero for the mock token. It is not an independent audit of the hosted server, production infrastructure or Zama execution.
- **Public hosted endpoint is off by default**. Local test activation is not production provisioning, a live deployed endpoint, or permission to move funds. Dedicated Postgres, HTTPS, WAF, monitoring, migration and an operator enable decision are still required before external users can connect.

## November 11, 2026 — compact typography, real saved-market workflow, and navigation

- Reduced oversized marketing and workspace display headings, tightened spacing, retained existing font families/brand palette and improved readable hierarchy across desktop and phone. Added keyboard-accessible native dialog navigation with `Ctrl/⌘ + K`, including search, Enter, Escape and existing customer routes.
- Replaced repetitive unavailable financial-stat tiles on `/dashboard` with an authenticated backend workspace section. It retrieves real, per-wallet research-profile counts/expiry and public market bookmarks; unauthenticated, mismatched wallet or unavailable backend states explicitly show no private records or fake figures. No new profitability, portfolio or successful-agent-trade claims.
- Added `/markets/pair/[chain]/[pairAddress]` to inspect a source-bound public EVM pool, display price/volume/liquidity/risk data only when returned by DEX Screener, and optionally save its exact chain/address through owner-authenticated backend controls.
- Added `0004_owner_market_watchlist.sql`, bounded 25-per-owner durable list in PostgreSQL with strict chain/address schema and serialized concurrent writes, `/api/watchlist` owner-scoped CRUD, `/api/workspace/overview` real aggregate backend, and navigation from market research and account settings to the saved dashboard. The additional table stores **public market identifiers only**, never private balances, positions, private strategies, wallet signing keys, trades or real P&L.
- No public-chain deployment or financial execution. The Next.js backend is the actual owner-scoped account control plane; the separate Fastify service stays public-metadata-only. A production Postgres migration and approved HTTPS configuration are required before this owner-saved workflow is live outside the disposable integration environment.

### Verified local checks — owner-saved research and compact UX

- A fresh disposable PostgreSQL 16 migration and local Anvil deployment passed. Actual production Next.js HTTP login tests passed EOA and ERC-1271 wallet authorization, owner isolation and revocation, strict Origin, profile counts, owner-only public-pair bookmarks, invalid/extra-field rejection, idempotent duplicates, unauthorized removal, signed-out denial and **29 concurrent watchlist saves limited to 25 accepted / 4 refused**.
- **75/75 Vitest application/SDK/MCP tests** passed with `LOCAL_INTEGRATION=1` and a fresh local chain. **27/27 Foundry contract tests** passed. No real value execution or external-wallet FHE signature was attempted.
- **10/10 Chromium browser tests** passed with a fresh local Anvil vault: marketing and workspace typography bounds, responsive 320/360/390/430/768/1024/1440px views, keyboard quick navigation, direct market-detail links, existing wallet policy flows and mobile navigation. An initial search test exposed the unintuitive `confidentiality` label for the query `privacy`; this was corrected. The browser vault test required a fresh local fixture after prior tests had consumed a session, and the clean rerun passed. No screenshot or video generated.
- Final Next.js production build, all-workspace TypeScript checks, Biome lint, Prettier, `pnpm verify:swap:source` and existing security-scan triage passed. The scanner still reports only its documented timestamp warnings for the separate development vault/factory, not a new finding in this feature. **This does not constitute a full security audit** of the UI/backend.
- The owner-backed watchlist is implemented but is **not automatically live for public users**: operator-configured HTTPS auth origin/RPC, PostgreSQL migration `0004_owner_market_watchlist.sql` and production acceptance remain necessary. Financial execution stays disabled. GitHub CI result must be checked separately after pushing.

## November 12, 2026 — self-service public research and project-readiness report

- Added a full `/saved` workspace route and sidebar/quick-navigation/dashboard/Markets/Settings links. All 25 owner-saved public pair identifiers are visible (not only the dashboard's newest five), with individual remove controls that work independently of market provider uptime. CSV export is generated in the browser from the currently loaded list, and contains only network, pool address and saved timestamp; no owner address or private financial data is appended. A typed `CLEAR MY MARKETS` confirmation protects full-list deletion.
- Added a strict bulk `DELETE /api/watchlist` path behind the existing SIWE session and exact-Origin checks. Server-side deletion is scoped to owner address and authentication-chain ID and uses the same per-owner Postgres transaction advisory lock as saving. Incorrect confirmation, extra fields, cross-origin or anonymous attempts fail closed; repeat clears return 0 and new saves work afterward. This never alters agent profiles, session keys, wallet permissions, vault balances or confidential token values.
- Created `docs/PROJECT_PROGRESS.md` as a grounded architecture/status readout. Current product is a real research and account application, **not** an independently proven confidential-trading protocol. The hosted account backend remains operator-provisioned, and neither the new page nor the tests prove a live customer production database or financial readiness.

### Verification on disposable local infrastructure

- **75/75 Vitest checks passed**, including local Anvil SDK/MCP integration, after a fresh local contract deployment and PostgreSQL 16 migration. **27/27 Foundry tests** passed (10 policy, 13 vault, 3 adversarial token, 1 invariant suite).
- Real production-build HTTP `pnpm test:agent-accounts` passed EOA and ERC-1271 wallet sign-in, replay refusal, per-owner record isolation, existing 25-item concurrent save cap, wrong/missing/extra clear confirmation refusal, wrong Origin, anonymous clear refusal, confirmed removal of 25 records, repeat clear returning 0, successful re-save, intact agent profiles, and logout denial. `pnpm test:profile-mcp` passed its existing read-only signed-owner MCP scopes, token revocation and denied transaction capability checks.
- **11/11 Chromium browser tests passed**, including the new wallet-attached `/saved` CSV download, single-record removal and typed full-list deletion, along with viewport checks across 320, 360, 390, 430, 768, 1024 and 1440px. All browser transaction activity used a disposable Anvil fixture only; no screenshots/traces were generated.
- TypeScript typecheck, Next production build, Biome lint, Prettier formatting, official Zama Sepolia source digest check and the configured static analyzer all passed. The analyzer's pre-existing triaged timestamp findings remain and it is **not** an independent audit of the web/API/privacy module.
- **No external production DB was altered, no mainnet permission was enabled, no private swap executed, and no new public-chain deployment was broadcast.** GitHub CI should be confirmed independently after this code is pushed.

### GitHub browser hydration correction — November 12, 2026

The first GitHub CI run for the saved-markets milestone (`43278398678`) passed the Security job and all Verify stages through production build and real HTTP authentication, but failed one _pre-existing_ quick-navigation desktop browser test. Its test immediately pressed `Ctrl+K` after `page.goto`, racing React's installation of the keyboard event handler; the dialog was not yet present on the slower CI runner. The test now first activates the actual Quick Navigation button and confirms its dialog can open/close (proving hydration), then independently checks `Ctrl+K` and Escape. Two targeted browser cases passed locally. This changes test readiness synchronization, not the product's session authority, routing rules or financial execution gates. The corrected commit's full GitHub result must be independently checked.

## November 12, 2026 — independent Sepolia confidential venue identity and session-scope preflight

Implemented a source-pinned, two-independent-RPC **read-only** check of the official registered Sepolia Zama ConfidentialSwap UUPS proxy in `packages/shared/src/venue-quorum.ts` and `scripts/audit-confidential-venue.ts`. It first validates the SHA-256 registry bytes and deployment metadata, then checks two separately configured HTTPS providers' chain ID, block height, EIP-1967 implementation storage, proxy/implementation code hashes and UUPS UUID. It compares all identity observations within 32 blocks and requires unchanged code relative to a reviewed historical baseline. Missing/contradictory data, unexpected upgrade, wrong chain, stale/missing blocks or RPC errors **fail closed**, never switching to an executable fallback. `pnpm verify:swap:quorum` returns a sanitized code-only report and nonzero exit code when quorum is missing; successful evidence is explicitly captured via `pnpm verify:swap:quorum --write-evidence` in `docs/evidence/confidential-swap-quorum.json`.

Actual **November 12, 2026** Sepolia checks via independently operated Tenderly and ethPandaOps RPCs matched code identity at block **12,120,685**, with proxy `0xab86445f72A64A99C8d248dcE004915B45C88e20`, implementation `0x93FA553AFd73952105450264620eA08aBa7B52d5`, and code digests matching the existing November 8 reviewed record. One different RPC was internally inconsistent (reported a block but refused a same-block code read) and another would not serve Sepolia in its free plan; no automatic downgrade of evidence followed. Provider operators are not formal independent consensus witnesses and bytecode equality is **not** proof of encrypted swap availability or security.

Added `packages/shared/src/confidential-session-review.ts` with a strict **non-signing, non-executable** proposed smart-account/delegate/venue/selector scope (Sepolia-only, exact registry venue, 1–10 review actions, 24h maximum validity window, 128-bit nonzero review nonce). It denies public ERC-20 transfer/approval and UUPS upgrade selectors, arbitrary calldata, plaintext amounts or token direction fields, model-supplied permissions, invalid window/address/chain, and privileged future capability. `reviewable` only signals well-formed metadata for a human security review; all replies unconditionally include `executionAllowed:false`, `canSign:false`, `canInstallModule:false`, `canApproveTokens:false`. No EIP-712 signature, ERC-4337 UserOperation, ERC-7579 module, smart-account custody, ledger execution or Zama ciphertext proof was added. Detailed missing approvals and acceptance gates: `docs/CONFIDENTIAL_EXECUTION_FOUNDATION.md`.

### Verification

- **13 new tests** across `tests/venue-quorum.test.ts` and `tests/confidential-session-review.test.ts`: cross-provider identity mismatch/upgrade drift, baseline tampering, block spread, wrong chain, missing RPC, unverified UUPS code, invalid or time-expired session, privileged public selector, plaintext/ciphertext/pair field injection and unconditional signing/trading denial.
- Local Anvil freshly deployed; full `LOCAL_INTEGRATION=1 pnpm test` **88/88 passed in 18 suites**. Existing Foundry **27/27** tests passed, including fuzz and invariant tests. Typecheck, Biome lint, Prettier, Next.js production build, Solidity formatting, pinned official Sepolia registry SHA-256 and configured security analyzer passed. No generated or contract bytecode was modified.
- The live two-provider code check completed successfully after the verifier's own manifest-integrity enforcement. It stored no RPC URL, credentials, keys, encrypted handles or personal data. **No onchain transactions were made on Sepolia, no swap, no wallet permission issued, no production financial execution or private decryption enabled.**
- Browser and GitHub CI results are verified separately before reporting final delivery; no screenshot or demo-data artifacts should be committed.

### Final browser verification and native dialog fix — November 12, 2026

After a clean local Anvil redeployment and rebuilding the production frontend, the **full Chromium browser suite passed 11/11 tests**, including wallet simulation/permission controls and responsive layouts. Its quick-navigation component had an intermittent race where a React-controlled `open` boolean could disagree with the native `<dialog>` after repeated `Ctrl/⌘+K` and Escape. It now relies on the native dialog's actual `open` state, with stable keyboard callbacks and a new three-cycle reopen regression on desktop and mobile. An intermediate browser run failed because the local wallet test fixture had already consumed an Anvil session, and a prior run had tested stale production build output; both were corrected by rebuilding and redeploying the disposable local fixture. Neither failure changed a financial permission or any confidential execution gate.

**Final local test summary:** 88/88 application/integration tests across 18 Vitest files, 27/27 Foundry checks including fuzz and invariants, 11/11 Chromium UI cases, six-workspace TypeScript checks, Biome, Prettier, Next production build, Solidity formatting, static security scan under its existing triage, official registry digest, and independent live read-only Sepolia code quorum all passed. No wallet secrets, user assets, approvals, ciphertext signing, public deployment transactions or active trading permissions were used. GitHub workflow status must be separately confirmed after pushing.

## November 13, 2026 — live ERC-1271 wallet signer-change and hosted research-key invalidation

- Added a **cryptographically authenticated, encrypted** proof-backed ERC-1271 session type in the real Next.js account backend. A smart-wallet login now stores the original bounded SIWE message/signature only as AES-256-GCM ciphertext with a new random IV, under the operator's server-only 32-byte `PRIGENFI_AUTH_PROOF_KEY`. Associated authenticated data includes the owner, chain and SHA-256 browser-session token. Ordinary EOA logins remain stored only as hashed random sessions and are classified by actual ECDSA signer address recovery rather than trusting `eth_getCode` alone. No proof material or keys are returned by the session API, logged, committed or exposed to an agent host.
- Protected ERC-1271 browser requests now revalidate the original signature via live onchain `isValidSignature`; RPC problems fail closed, while actual invalidation atomically revokes all earlier contract-owner sessions and hosted research bearer credentials belonging to that wallet and chain. Concurrent old-session invalidation cannot revoke a fresh new-owner login whose original session row was already deleted. New contract-wallet sign-ins also invalidate previously issued owner credentials. The client never receives financial execution authority.
- Every hosted research MCP key now captures `auth_kind` and, for ERC-1271, its issuing browser-session hash. Contract-issued bearer tokens are verified against that session's **current** ERC-1271 signature on **every** HTTP exchange, even when the browser is closed, and expire no later than the 2-hour parent session. EOA research keys retain their existing up-to-24-hour owner/profile scope. Legacy or untracked bearer credentials fail closed. This remains opt-in, research-only and not OAuth 2.1 or an ERC-4337/7579 capital policy.
- Explicit, idempotent `0005_erc1271_session_authority.sql` adds signature-proof and issuer-lineage columns and **deliberately invalidates all pre-upgrade browser sessions and hosted research keys**. No historical session is silently classified as an EOA, including previously admitted contract accounts. The migrator verifies the new columns after applying DDL. Production operators must back up and approve migration, configure the secret manager key on all Next.js instances, and inform users to sign in and reissue read-only research credentials. No production DB was modified in this build.
- Upgraded the local-only `LocalAuth1271` Anvil helper to rotate the signing EOA, without creating or deploying a customer custodial contract. `scripts/verify-agent-accounts.ts` now proves positive contract login, encrypted database proof (no plaintext signed message/signature), live hosted MCP authentication, actual onchain signer change, **immediate MCP denial before any browser request**, browser session invalidation, automatic Postgres key revocation, refusal of the previous signer and successful new-owner login with research continuity. Separate `scripts/verify-profile-mcp.ts` confirms normal EOA owner-only research MCP, token issuance, revocation, quotas and remote protocol handshake still work.

### Tests and launch boundaries

- **91/91 Vitest tests in 19 suites** passed, including 3 new AES-GCM credential-context, random-IV, authentication-tag-tampering and key-rotation tests. **27/27 Foundry tests** and **11/11 Chromium desktop/mobile/wallet tests** passed against a freshly redeployed disposable local Anvil vault. Real production-build Next.js HTTP tests for EOA/rotatable ERC-1271 wallet login and hosted MCP passed with a throwaway local PostgreSQL 16 instance, explicit five-migration schema and ephemeral in-process encryption key.
- All six workspace TypeScript typechecks, Biome lint, Prettier, Solidity formatter, production Next build, source-pinned official Zama registry digest and configured Slither security scan under its existing timestamp triage passed. These checks do not amount to an independent application/contract audit. No browser screenshots, video, or mock financial histories were produced.
- **No ERC-7579 validator, audited smart-account spending delegate, signed UserOperation, confidential RFQ order, Sepolia-funded trade, or mainnet transaction was performed or enabled.** The remaining financial release blockers are a separately vetted account-module onchain policy, exact verified Zama RFQ ABI and supported pair, FHE ciphertext/ACL settlement proof, audited confidential spend limits, finality reconciliation and operator-reviewed mainnet activation. The GitHub CI outcome for this new commit must be verified independently after push.

## November 27, 2026 — Milestone 1: read-only ERC-7579 smart-account compatibility assessment

Audit baseline: `main` = `b7ab030`, GitHub run `43455300868` green; no open pull requests; no ERC-7579 code existed in the repository before this milestone (any separate local prototype was **not** present and was not incorporated). Root `CLAUDE.md` was added.

- Added `packages/shared/src/erc7579-assessment.ts`: block-pinned, raw-`eth_call`, strictly decoded assessor that classifies an address as `no-contract-code`, `not-erc7579`, `self-reported-unreliable`, `self-reported-erc7579` or `reviewed-implementation`. It detects ERC-1967 proxies and EIP-7702 delegations, probes undefined module/mode values, a codeless phantom module and empty-signature ERC-1271 acceptance, and fails closed on transport errors. The reviewed-implementation registry is **empty**; every result carries `executionAllowed/canSign/canInstallModule/canGrantSession: false`.
- Canonical sources: `ethereum/ERCs` `erc-7579.md` (Draft, SHA-256 recorded) and lockfile-pinned OpenZeppelin 5.6.1 `draft-IERC7579.sol`/`AccountERC7579`. Selectors are cross-checked in both Foundry and Vitest.
- Added Anvil-only fixtures `contracts/test/helpers/Erc7579Fixtures.sol` (OZ account + deny-all validator, overclaiming, malformed, plain contract) and `contracts/test/Erc7579Fixtures.t.sol` (selector equality, OZ self-report, no signature acceptance, **outsider cannot `installModule` or `execute`**, fuzzed undefined module types).
- Added read-only operator CLI `pnpm assess:account` (loopback for 31337; operator HTTPS RPC env for Sepolia; URL never printed). Not exposed through MCP or HTTP.
- Docs: `docs/SMART_ACCOUNT_COMPATIBILITY.md`; DECISIONS, NEXT_STEPS, ARCHITECTURE updated.

### Verification (run in this session)

- Foundry **32/32** (27 existing + 5 new, incl. 512-run fuzz); `forge fmt --check` clean. Environment note: Foundry v1.8.1 release binaries and official solc 0.8.30 static binary from GitHub were used with `FOUNDRY_OFFLINE=true` because `binaries.soliditylang.org` is blocked here.
- Fresh Anvil + `pnpm local:deploy` + `LOCAL_INTEGRATION=1 pnpm test`: **124/124 tests in 21 files** (32 new unit tests, 1 new live-Anvil integration test deploying real fixture bytecode; deployer nonce unchanged across assessments).
- `pnpm typecheck` (6 workspaces + tools), `pnpm lint`, `pnpm format:check` passed.
- **Skipped in this session:** `pnpm build`, `pnpm test:browser`, Postgres-backed `test:agent-accounts`/`test:profile-mcp`, Slither. No web, auth, MCP or `contracts/src` code changed; CI runs these on push and its result must be checked independently.
- **Not done:** no public-chain account was assessed; no smart-account stack selected; no module installed; no signature, UserOperation, approval, deployment or Sepolia/mainnet transaction.

## November 27, 2026 — Milestone 2 first slice: prototype account and scoped session executor (Anvil-only)

- Milestone 1 was fast-forwarded to `main` at the owner's request (`558ed1e`); GitHub run `46034979850` **passed** (verify + security jobs, including browser, Postgres auth/MCP and Slither).
- Added `contracts/src/accounts/PrigenAccountPrototype.sol` (OZ 5.6.1 `AccountERC7579Hooked` + `SignerECDSA`, delegatecall refused) and `contracts/src/accounts/SessionCallExecutor.sol` (owner-configured, agent-bound, single-selector, zero-value, expiring, call-capped, revocable executor; token/approval/ERC-7984/module/upgrade selectors forbidden). Neither is in the generated production ABIs, deployed publicly, or connected to MCP/web.
- Stack evidence: OpenZeppelin v5.4/v5.6 audit PDFs downloaded and their scope trees checked for the account files (first-party audits; 5.6.1 delta unreviewed). ERC-7984 selectors were derived from the pinned `@zama-fhe/sdk` ABI; one guessed `setOperator` selector was caught as wrong by `cast sig` and corrected before commit.
- `scripts/security-scan.py` now scans both new contracts, with exact triage (executor session timestamps; one OZ virtual-dispatch dead-code false positive). An unused-return finding was fixed in code rather than triaged.

### Verification (run in this session)

- Foundry **52/52** across 6 suites (20 new session tests including two 512-run fuzzes); `forge fmt --check` clean.
- Fresh Anvil + `pnpm local:deploy` + `LOCAL_INTEGRATION=1 pnpm test`: **125/125 in 22 files**, including a new live session-lifecycle test (EntryPoint impersonated via `anvil_impersonateAccount`, no keys).
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check` passed. Slither 0.11.6 via `scripts/security-scan.py` passed on all five targets (local run used the official solc 0.8.30 binary through `PRIGENFI_SLITHER_SOLC`).
- **Skipped locally:** `pnpm build`, `pnpm test:browser`, Postgres `test:agent-accounts`/`test:profile-mcp` (no web/auth code changed; CI runs them).
- **Not done:** no real EntryPoint/bundler UserOperation, no recovery, no encrypted budget, no venue, no Sepolia/mainnet deployment or transaction, no independent audit.

## November 27, 2026 — owner permission preview, operator runbook and value-free config check

- Milestone 2 commit `1a3acc5` on `main`: GitHub run `46036298416` **passed**.
- Added `packages/shared/src/session-permission.ts` and the read-only local MCP tool `agent_session_permission_preview` (default server now has **10 tools**; `agent:connect --check`, tests and current docs updated, hosted MCP endpoints unchanged). It mirrors `SessionCallExecutor.grantSession` and returns a plain-language owner summary and rejection reasons; never calldata, signatures, installs or grants.
- Parity evidence: source-parsing unit test (selector set and limits); live-Anvil differential test of 90 seeded grants requiring identical verdicts and first revert reasons; mutation check (limit 100→99) caught by both. The public `prigenfi-confidential-readiness` skill now tells hosts how to present the preview.
- Added `pnpm env:check` (`scripts/env-check*.ts`): validates configuration with the app's own account-config validator and reports status codes only; flags signing secrets and server secrets in `NEXT_PUBLIC_*`; tests prove configured values, hosts and secrets never appear in output. `.env.example` now lists every variable the code reads (previously missing `PRIGENFI_PUBLIC_MCP_ENABLED`, both venue RPCs and `PRIGENFI_ASSESS_SEPOLIA_RPC`).
- Added `docs/LOCAL_OPERATOR_RUNBOOK.md` (owner-only actions, config locations, local and Sepolia steps, blockers) and `docs/CLAUDE_CLI_PROMPTS.md` (eight guarded prompts for local Claude Code sessions).
- **Failure found and fixed during verification:** running the full `LOCAL_INTEGRATION=1` suite, the new chain-mutating tests (EntryPoint impersonation, `setNextBlockTimestamp`) interfered with the shared Anvil used by the vault/MCP tests (`No Signer available`, a failed MCP proposal, a nonce check). Each passed alone. `tests/helpers/ephemeral-anvil.ts` now gives each of those three tests a private throwaway Anvil on a free loopback port; the full suite then passed **167/167 three consecutive times** on fresh chains.
- Verification run here: Foundry 52/52; `LOCAL_INTEGRATION=1 pnpm test` 167/167 in 25 files (×3); `pnpm agent:connect --check` (10 tools); typecheck, lint, format:check and `pnpm build` passed. **Skipped locally:** `pnpm test:browser` and Postgres `test:agent-accounts`/`test:profile-mcp` (no UI or auth code changed; CI runs them). No contract changed, so Slither was not rerun.

## November 29, 2026 — local operator machine: setup and full verification of `f5b9cfe`

First full run on the owner's own machine (prompt 1 in `docs/CLAUDE_CLI_PROMPTS.md`). No code changed. Before fast-forwarding to `f5b9cfe`, the checkout held an older, uncommitted read-only ERC-7579 prototype (`packages/shared/src/modular-account-audit.ts`, `scripts/audit-modular-account.ts`, two manifest entries and an earlier handover `CLAUDE.md`). `erc7579-assessment.ts` / `pnpm assess:account` supersede it. It was preserved in a git stash and an out-of-repo backup rather than merged or deleted.

- Toolchain: Node **22.22.0** (matches `.node-version`; selected via nvm because a system Node 26.8.1 is first on `PATH`), pnpm 10.34.6, Foundry/Anvil v1.8.1 (`982849d`), Playwright 1.65.0 Chromium, Slither 0.11.6 (`.venv`).
- `pnpm install --frozen-lockfile` passed. Its only error was pnpm's self-update registry check, which has no effect on the install.
- `pnpm contracts:build` passed; `git status` showed **no changes** to `packages/shared/src/generated` or anywhere else. Forge lint notes only.
- Fresh `anvil --silent` + `pnpm local:deploy` passed (chain 31337, disposable unlocked accounts only).
- `pnpm typecheck` 6/6 workspaces; `pnpm lint` (Biome, 148 files) and `pnpm format:check` passed.
- `pnpm test:contracts`: **52/52** in 6 suites, 0 skipped. `forge fmt --root contracts --check` clean.
- `LOCAL_INTEGRATION=1 pnpm test`: **167/167** in 25 files, 0 skipped.
- `pnpm build`: production Next.js build passed (23 static pages generated).
- `pnpm test:browser` against a freshly redeployed Anvil vault: first run without `LOCAL_INTEGRATION=1` gave 10 passed / **1 skipped** (the actual local vault wallet test is gated on that variable). Rerun on a new Anvil + redeploy with `LOCAL_INTEGRATION=1` (as in CI): **11/11 passed**, 0 skipped.
- `python3 scripts/security-scan.py`: passed. All five targets were within the existing triage (AgentVault 2, VaultFactory 2, MockUSD 0, PrigenAccountPrototype 1, SessionCallExecutor 3 findings).
- **Not run in this session:** Postgres-backed `pnpm test:agent-accounts` / `pnpm test:profile-mcp` (prompt 2), any Sepolia read-only verification (prompt 3), `pnpm verify:swap:source`. No public-chain transaction, signature, module install, deployment or migration of a non-disposable database was performed.

## November 29, 2026 — local operator machine: Postgres wallet sign-in backend (prompt 2)

- Disposable `postgres:16-alpine` (16.15) container `prigenfi-pg`, published on **127.0.0.1:5432 only**, local-only credentials. `apps/web/.env.local` (git-ignored, mode 600) was created per `LOCAL_OPERATOR_RUNBOOK.md` §3 for chain 31337. `PRIGENFI_AUTH_PROOF_KEY` was generated with `openssl rand -hex 32` directly into the file and never printed.
- `pnpm env:check --file apps/web/.env.local`: all account-service and hosted-MCP entries OK. 4 expected warnings (Sepolia browser RPC default, two venue-quorum RPCs, Sepolia assessment RPC), all out of scope for local runs. "No invalid or dangerous configuration found."
- `pnpm db:agents:migrate` against the disposable DB: passed; six `prigenfi_*` tables present. It emitted one idempotent "column already exists, skipping" NOTICE.
- `pnpm build` passed. Production `next start` on 127.0.0.1:3000 with Anvil running and, for this run only, CI's overrides (`PRIGENFI_APP_ORIGIN=http://127.0.0.1:3000`, `AGENT_AUTH_TEST_URL=http://127.0.0.1:3000`, `PRIGENFI_MCP_HTTP_ENABLED=true`, `PRIGENFI_PUBLIC_MCP_ENABLED=true`). `.env.local` keeps `http://localhost:3000` and hosted MCP off for normal use. The test scripts send `Origin: AGENT_AUTH_TEST_URL`, so the origin must match the test URL.
- `pnpm test:agent-accounts`: **PASS** (Anvil EOA and rotated ERC-1271 signer, encrypted proof at rest, session/MCP revalidation and key revocation, nonce replay, owner isolation, caps, logout, strict origins).
- `pnpm test:profile-mcp`: **PASS** (Streamable HTTP MCP handshake, wallet research profile, forbidden networks/markets, cross-origin denial, token rotation/revocation, no trading tools).
- Test server stopped afterwards; the container was left running. Server log contained no key-like values.
- No public-chain activity, signature, module install, or migration of any non-disposable database.

## November 30, 2026 — Vercel services configuration (not deployed)

- Added root `vercel.json` (services mode). `web` = `apps/web` (Next.js) on the catch-all, so all Next.js `/api/*` routes (auth, MCP, agents, watchlist, markets, workspace) stay on the web service. `api` = `services/api` (Fastify, public metadata) at `/metadata/*` with a service `request.path` transform stripping the prefix. The auto-suggested `/api/(.*) → api` rewrite was rejected because it would have sent all 14 Next.js API routes to Fastify. No bindings: no service calls another (only `tests/api.test.ts` imports the API, in-process). No application code changed. The owner confirmed the service names, public paths and the absence of bindings.
- Checked: JSON validity and Prettier. Vercel behaviour taken from current Vercel docs (services routing, `request.path` transforms, Fastify `src/index.ts` entrypoint detection).
- **Not verified:** `vercel dev` / `vercel build` / preview deployment (project not linked), workspace TypeScript package resolution (`@prigenfi/shared` source exports) inside the services build. No Vercel project, environment variable, domain or deployment was created.

## December 5, 2026 — crypto-agile account prototype and post-quantum inventory

- `contracts/src/accounts/PrigenAgileAccountPrototype.sol` (v0.2, Anvil-only, unaudited): OZ 5.6.1 `AccountERC7579Hooked` + `MultiSignerERC7913` + `ERC7739`; threshold ERC-7913 owner signers, atomic `rotateSigner`, unsafe-signer rejection, 16-signer cap, delegatecall refused, replay-safe ERC-1271.
- `contracts/test/PrigenAgileAccountPrototype.t.sol`: 14 tests (ECDSA and P-256 signers via `ERC7913P256Verifier`, ECDSA→P-256 migration, 2-of-3 recovery, duplicate-signer rejection, unreachable thresholds, unsafe signers, cap, authorization, agent session cannot target signer management, ERC-7739 cross-account replay refusal, 512-run fuzz).
- Mutation check: removing the precompile/zero check, self check, cap, ERC-7739 fallback, delegatecall refusal or rotation guard each made the suite fail; restored source passes.
- `packages/shared/src/crypto-inventory.ts` + `tests/crypto-inventory.test.ts` (5 tests): 15 inventoried primitives with evidence; the coverage test fails on any uninventoried crypto call site (mutation-checked); vendor evidence is read from the installed `@fhevm/sdk` (ML-KEM-512 user decryption, 65-byte ECDSA EIP-712 KMS/coprocessor signatures).
- `docs/POST_QUANTUM_READINESS.md`, decision record, architecture and next-steps updates.
- Commands run in the cloud session: `forge test` (66 passed: 52 existing + 14 new), `forge fmt --check`, Slither via `scripts/security-scan.py` (agile account: 0 findings; existing triage unchanged), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` (see below for integration). Not run here: browser suite and Postgres-backed tests (no UI or auth code changed).

## December 5, 2026 — Zama confidential vault research, catalog and read-only verifier

- Research from Zama's public GitHub (zama.org/docs/app hosts unreachable from the cloud session): `zama-ai/sdk` 19873b2 (`@zama-fhe/sdk` 3.9.2 vault client and guides) and `zama-ai/protocol-registry` `testnet.json` (byte-identical to the pinned snapshot, SHA-256 68be316c…). Findings in `docs/CONFIDENTIAL_VAULTS.md`.
- `packages/shared/src/confidential-vaults.ts`: catalog derivation from the pinned registry (15 Sepolia vaults linked, 2 reported unlinked), read ABI, `assessConfidentialVault()` with revert/transport separation, `executionAllowed:false`.
- `pnpm verify:vaults` (read-only, pinned block, registry hash check); `--catalog-only` ran here. **Not run against Sepolia** — no Sepolia RPC is reachable from the cloud session; owner runs CLI prompt 9.
- Tests: `tests/confidential-vaults.test.ts` (7) and `tests/confidential-vaults-local.test.ts` (live Anvil vs `contracts/test/helpers/ConfidentialVaultFixtures.sol` read stubs, not Zama code). A flake (cached `getBlockNumber`) was found and fixed by pinning reads to receipt blocks / `cacheTime: 0`; then 12/12 repeated runs passed. Mutations removing the batcher→vault identity check or reporting a missing `closed()` as `false` each fail the suite; a transport-as-revert mutation was not caught by the read path (transport failure is caught earlier at `getCode`), noted as a gap.
- Swap: registry lists CONFIDENTIAL_SWAP on Sepolia/mainnet; the SDK has no swap/RFQ module; announcements describe an invite-only beta. Swap execution remains blocked.
- CLI prompts 9 (read-only vault check) and 10 (first deposit; owner signs with Foundry keystore via `cast send --account`, Claude never touches the key) added.

## December 5, 2026 — Master A phase 1: local verification of `39e8847` (operator machine)

- Toolchain: Node 22.22.0 (nvm; matches `.node-version`), pnpm 10.34.6, Foundry/Anvil v1.8.1, Playwright Chromium, Slither 0.11.6 (`.venv`).
- `pnpm install --frozen-lockfile` passed. `pnpm contracts:build` passed; `git diff packages/shared/src/generated` empty.
- `pnpm typecheck` 6/6 workspaces; `pnpm lint` (Biome, 155 files), `pnpm format:check`, `forge fmt --root contracts --check` passed.
- `pnpm test:contracts`: **66/66** in 7 suites, 0 skipped.
- Fresh `anvil --silent` + `pnpm local:deploy` + `LOCAL_INTEGRATION=1 pnpm test`: **180/180** in 28 files, 0 skipped.
- `pnpm build` passed. New Anvil + redeploy, then `LOCAL_INTEGRATION=1 pnpm test:browser`: **11/11** passed, 0 skipped.
- `python3 scripts/security-scan.py` passed within existing triage: AgentVault 2, VaultFactory 2, MockUSD 0, PrigenAccountPrototype 1, SessionCallExecutor 3, PrigenAgileAccountPrototype 0.
- First local browser and Slither run covering the December 5 agile-account and confidential-vault commits. No code changed.

## December 5, 2026 — Master A phase 2: Postgres wallet sign-in backend at `db73930`

- Fresh disposable `postgres:16-alpine` container `prigenfi-pg` (127.0.0.1:5432 only). The November 29 container was renamed `prigenfi-pg-20261129` and left stopped, not deleted. `apps/web/.env.local` was regenerated (mode 600) with a new `openssl rand -hex 32` proof key that was never printed.
- `pnpm env:check --file apps/web/.env.local`: all account and hosted-MCP entries OK, 4 expected Sepolia warnings, "No invalid or dangerous configuration found."
- Fresh Anvil + `pnpm local:deploy`; `pnpm db:agents:migrate` passed (tables verified, chain 31337).
- Production `next start` on 127.0.0.1:3000 with CI's per-run overrides (`PRIGENFI_APP_ORIGIN`/`AGENT_AUTH_TEST_URL=http://127.0.0.1:3000`, both hosted MCP flags `true`): `pnpm test:agent-accounts` **PASS**, `pnpm test:profile-mcp` **PASS**. Server stopped afterwards; no 64-hex values in its log.

## December 5, 2026 — Master A phase 3: read-only Sepolia evidence — **skipped: no RPC**

- `SEPOLIA_RPC_URL`, `PRIGENFI_VENUE_PRIMARY_RPC`, `PRIGENFI_VENUE_SECONDARY_RPC` and `PRIGENFI_ASSESS_SEPOLIA_RPC` were not exported in the operator shell (presence checked only; `pnpm env:check` reports the same four as warnings).
- **Skipped:** `pnpm verify:zama`, `pnpm verify:swap`, `pnpm verify:swap:quorum`, live `pnpm verify:vaults`. Built-in public fallbacks were deliberately not used, because this phase requires the operator's own RPCs.
- **Ran (no network):** `pnpm verify:swap:source` passed, `registry-sha256-verified`, source commit `93283992cc39`, SHA-256 `68be316c…d93b5`, unchanged from the pinned baseline, `tradingEnabled:false`. `pnpm verify:vaults --catalog-only` passed: 15 linked Sepolia vaults, 2 unlinked, same source hash.
- To finish this phase: export the four variables (two venue RPCs from different operators) and rerun prompt 3 and prompt 9.

## December 5, 2026 — Master A phase 4: OpenZeppelin diff review (not an audit)

- Fetched tags `v5.6.0` (`56a3de2`), `v5.6.1` (`5fd1781`) and the audited commit `68e4095` from the official GitHub repository. The audit baseline is unchanged: `audits/README.md` on `master` still lists v5.6.0 at `68e4095`.
- 40-file account closure, taken from compiler metadata: v5.6.0 = v5.6.1 = installed package for all 40. Audited→v5.6.0: 20 files changed, of which only `ERC7579Utils` affects bytecode. Rebuild attribution and a 20,000-run differential fuzz (mutation-checked) show the change is equivalent. Details in `docs/SMART_ACCOUNT_ARCHITECTURE.md`; hashes in `docs/evidence/openzeppelin-5.6-account-closure.json`.
- Checks: `pnpm format:check` passed. No contract or code changed, so the phase 1 suite results still apply.

## December 5, 2026 — Master A phase 3 (rerun): read-only Sepolia evidence with operator RPCs

The operator pointed to the repository-root `.env` (git-ignored). Only variable names were inspected, and `pnpm env:check --file .env` printed status only. All four RPC variables are present and HTTPS. **`env:check` reports `venue-quorum/independence` INVALID: primary and secondary venue RPCs are the same operator.** No URL was printed or recorded.

- `pnpm verify:zama`: passed. Registered Sepolia wrappers were read live.
- `pnpm verify:swap`: passed at Sepolia block 12278146. ConfidentialSwap proxy `0xab86…8e20`, implementation `0x93FA…52d5`, implementation code hash `0x9814915e…f003e`, proxy code hash `0x864cc9ad…f36a6`, UUPS confirmed. **Identical to the reviewed baseline** in `docs/evidence/`, so this is not a stop condition. `executionAllowed:false`, blockers unchanged (RFQ interface, pair liquidity, agent permission, encrypted settlement, public fallback forbidden).
- `pnpm verify:vaults`: `consistent` at block 12278146. Registry hash `68be316c…`, router has code, 15/15 linked vaults report accepting deposits, 2 registry entries unlinked (`CONFIDENTIAL_WINTERMUTE_WBTC_VAULT`, `FLOWDESK_AUSD_RWA_VAULT`). Read-only; no deposit made.
- `pnpm verify:swap:quorum`: **failed closed** with `INDEPENDENT_RPC_OPERATORS_REQUIRED`, as designed. Not rerun with a fallback; `--write-evidence` not used.
- Owner action: set `PRIGENFI_VENUE_SECONDARY_RPC` to a different operator, then rerun `pnpm verify:swap:quorum`.

## December 5, 2026 — Master A phase 5: real ERC-4337 UserOperations on Anvil

- EntryPoint **v0.8.0** pinned from the official eth-infinitism release and reproduced from source: sources = tag, recompiled init code = artifact, CREATE2 = canonical address, runtime = template outside immutables. Provenance in `docs/evidence/entrypoint-v0.8.0.json`.
- **Deviation recorded:** OpenZeppelin 5.6.1 accounts default to v0.9, which has no verifiable release artifact yet. Both prototypes now override `entryPoint()` to `ENTRYPOINT_V08` (decision record added). The first test run against the unpinned account failed 17/20 with `AccountUnauthorized(0x4337084D…)`, which is how this was found.
- New `EntryPointV08Harness`. Agile-account suite rewritten to real signed `handleOps` (20 tests, 6 new: ECDSA op, wrong signer AA24, replay AA25, P-256 op after migration, signer-management session target refused with `InvalidTarget`, expired session). `SessionCallExecutor` suite converted (20 tests). New live test `tests/userop-entrypoint-local.test.ts` signs via `eth_signTypedData_v4` on an unlocked Anvil account (no keys).
- Mutation checks: accept-any-signature (8 failures), EntryPoint unpinned (17 failures), outsider-signed live op (failure). All restored.
- Commands: `pnpm contracts:build` (no generated diff); `pnpm typecheck`; `pnpm lint` (first run failed with 2 `noUnsafeOptionalChaining` errors in the new test, fixed, then passed); `pnpm format:check`; `forge fmt --check`; `pnpm test:contracts` **72/72**; fresh Anvil + `pnpm local:deploy` + `LOCAL_INTEGRATION=1 pnpm test` **181/181** in 29 files; `scripts/security-scan.py` passed with findings unchanged. Gitleaks 8.30.1 (CI-pinned release, SHA-256 verified) on the new and changed files: no leaks.
- Not changed: no UI, so build/browser not rerun. The older TypeScript live tests still impersonate the EntryPoint. No bundler, paymaster or public chain involved.
- Side effect found while preparing this commit: the phase 3 runs of `pnpm verify:zama` and `pnpm verify:swap` rewrite `docs/evidence/zama-registry.json` and `confidential-swap-sepolia.json`. The `verify:zama` rewrite drops the historical cBRON/cXAUt/ctGBP provenance records that AGENTS.md says to keep. Both files were restored to their committed versions; the December 5 observation lives only in this log. Follow-up: make these scripts write evidence only behind an explicit flag, as `verify:swap:quorum --write-evidence` does.

## December 5, 2026 — Master A phase 6: owner permission preview and confidential vaults on `/agents`

- **Permission preview** (`apps/web/src/components/workspace/session-permission-preview.tsx`): the owner enters account, executor, agent, target, selector, window and call limit. `previewSessionPermission` from `@prigenfi/shared/session-permission` runs in the browser, and nothing is sent. The result shows plain-language rejection reasons (with the forbidden-function label), what the session would allow, the two checks that remain on-chain, and why it cannot be granted yet. **Grant session** is always `disabled`, with `aria-describedby` pointing to a plain-language reason. No signing, calldata, UserOperation or module install exists in the UI.
- **Confidential vaults panel** (`confidential-vaults-panel.tsx` + `GET /api/confidential-vaults`): 15 vaults from the pinned Zama registry, via new `@prigenfi/shared/confidential-vault-pinned`, a JSON import proven equal to the hash-checked snapshot by `tests/confidential-vault-pinned.test.ts`. Live checks run only with a server-side `SEPOLIA_RPC_URL` (https). There is no public fallback, so without it the panel states "unavailable" and why. The RPC URL is kept out of the `unstable_cache` key and out of responses (asserted in a browser test). `depositsEnabled:false`, `executionAllowed:false`, and the panel has no deposit or redeem control. In this run, `apps/web/.env.local` has no `SEPOLIA_RPC_URL`, so the UI showed "unavailable". **Live rendering against Sepolia was not exercised.**
- New browser spec `tests/browser/agent-permission.spec.ts` covers 320/360/390/430/768/1024/1440 px plus an API check: disabled grant with its reason, invalid input refused, ERC-20 `transfer` rejected, narrow session reviewable, 15 vault rows, live status either real or explicitly unavailable, no deposit/redeem buttons, no horizontal overflow after each result. No screenshots, video or traces.
- Mutation check: removing `disabled` from the grant button failed the spec. **Harness incident:** restoring and rebuilding via turbo replayed cached outputs over the mutant `.next`, so the next full browser run failed 7 tests. The cause was stale build output, not product code. Fix: `rm -rf apps/web/.next && pnpm build --force`. A rerun on the same Anvil then failed `wallet controls … local vault` with `SESSION_INACTIVE`, because the previous run had already paused and revoked that vault. On a fresh Anvil + `local:deploy` everything passed.
- Commands (final): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `forge fmt --check`, `pnpm test:contracts` **72/72**; fresh Anvil + `pnpm local:deploy` + `LOCAL_INTEGRATION=1 pnpm test` **182/182** in 30 files; `pnpm build --force`; `LOCAL_INTEGRATION=1 pnpm test:browser` **19/19**.

## December 6, 2026 — Master B v2 phase S0: preflight (read-only)

- Track A (agents + MCP) was started as a background subagent on local branch `track/agents-mcp`. It is merged separately.
- `pnpm env:check`, status only:
  - Root `.env`: both venue RPCs OK and from separate operators; assess RPC OK; account variables missing (they live in `apps/web/.env.local`).
  - `apps/web/.env.local`: account service OK for localhost.
  - `SEPOLIA_RPC_URL` is present in both files, checked by name only. `env:check` does not cover it, and both files point at the same provider (fingerprint compared, value not printed).
- `pnpm verify:swap:quorum`: **passed**. Primary at block 12284168 and secondary at 12284169 both observed `deployed-proxy`; `evidenceFromIndependentObservers:true`, `baselineMatches:true`. Implementation `0x93FA553A…52d5`, code hash `0x9814915e…f003e`, unchanged. No evidence written; that waits for owner confirmation of `--write-evidence`.
- `pnpm verify:vaults`:
  - First run at block 12284171: `unavailable`. `ROCKAWAYX_USDC_HIGH_YIELD_DEPOSIT_VAULT_BATCHER` reported no code together with a transport failure.
  - Rechecked read-only on three RPCs: 21,987 bytes of code, nonce 1. The first result was a transient RPC answer, correctly classed `unavailable`, not `inconsistent`.
  - Rerun at block 12284191: **consistent**, 15/15 vaults accept deposits. Steakhouse Confidential Prime USDC is consistent and accepting, with deposit batch 2102 and redeem batch 2100, not paused.
- `/agents` live vault panel under `pnpm dev`:
  - The first attempt never finished: the route did ~294 sequential reads at ~2 s per call (90 s–3.1 min), and the panel stayed on "Loading".
  - Fix: new `assessConfidentialVaultCatalog`, with bounded concurrency (8 in the route) and an overall deadline (60 s). On timeout it throws, so the result is never cached, and the panel shows `unavailable: RPC_TIMEOUT`. `verify:vaults` uses the same function without a deadline.
  - JSON-RPC batching was measured and rejected: batched requests timed out on this provider.
  - After the fix, two headless text reads (no screenshots) showed "Live status: matches registry at Sepolia block 12284270" and "…12284273" after 39 s and 31 s, with 15 rows and Steakhouse Confidential Prime USDC "Matches registry · open batch". The production caching path (`next start`) was not timed.
- Browser tests set `SEPOLIA_RPC_URL=http://127.0.0.1:9/` for the Playwright web server. This exercises the real "invalid server RPC → unavailable" path, so the browser suite no longer depends on an external RPC.
- Evidence overwrite fixed: `verify:zama` and `verify:swap` now write only with `--write-evidence`. Writes merge: `retainedRecords` keeps assets that are no longer observed, and `history` keeps previous swap observations (`scripts/lib/evidence.ts`, `tests/evidence-write.test.ts`). Both scripts ran without the flag: zama passed; swap was `deployed-proxy` at block 12284265 with the implementation unchanged; `docs/evidence` stayed untouched.
- Checks: `typecheck`, `lint`, `format:check`, `forge fmt --check`, `test:contracts` **72/72**; `local:deploy` + `LOCAL_INTEGRATION=1 pnpm test` **188/188** in 31 files. **Correction (recorded later the same day):** this was _not_ a fresh Anvil. The restart failed with "Address already in use" because `kill $(cat scratchpad/anvil.pid)` read a PID file the Track A subagent had overwritten, which killed its Anvil instead of the Dec 5 one (pid 215641). The run used that existing chain with a new deploy on top. The fresh-chain rerun is in the Track A merge entry below; `rm -rf apps/web/.next && pnpm build --force`; `test:browser` **19/19**.

## December 6, 2026 — Master B v2 Track A merged: agent strategy proposals, owner inbox, proposal MCP tools

- Built by a background subagent in an isolated worktree on local branch `track/agents-mcp`: 10 commits, `3851a18`…`8889ee8`, including a merge of main `0083802`. Merged with `git merge --no-ff` as `62e0278`; never force-pushed. Full design is in `docs/AGENT_ORCHESTRATION.md`.
- What was built:
  - **Typed proposals** in `packages/shared/src/strategy-proposals.ts`, kinds `research-only` and `confidential-vault-deposit`. No amount field; a deposit carries only a coarse `small | medium` sizing hint. Text is checked for money amounts and long hex.
  - **Pure policy:** catalog, chain 11155111, expiry, research freshness, risk acknowledgements, live vault status (per vault id; missing means unavailable) and no public fallback. Always `executionAllowed:false`.
  - **Migration 0006:** owner-scoped proposals with idempotency keys. Amount and calldata keys are refused by a database CHECK. The decision trail is append-only, enforced by UPDATE/DELETE/TRUNCATE triggers.
  - **`/api/proposals`** list, detail and decision routes on the SIWE/ERC-1271 session. Decisions require a same-origin request; another owner's proposal returns 404.
  - **MCP:** `confidential_vault_catalog`, `confidential_vault_status` (built on `assessConfidentialVaultCatalog`), `agent_strategy_propose` (stdio returns a draft only; the hosted owner-scoped endpoint creates a pending proposal) and `agent_proposal_status`. Stdio tools 10→14, hosted 5→9. No signing, calldata or execution tools.
  - **`/agents` inbox** with approve/reject confirm steps. Approving a deposit shows "You will sign the deposit yourself in your wallet; nothing has been sent." No amount input.
  - Playwright `PLAYWRIGHT_PORT` (default 3000); verify scripts read `LOCAL_RPC_URL`; `test:proposals` added to CI.
- Review in the main session: read the full diff, focusing on schema and policy, migration, the owner scoping of every query, the routes, both MCP surfaces and the inbox. No blocking issues. Two follow-ups went to NEXT_STEPS: S3 needs a place on the trail for tx-hash evidence, and the stale CLAUDE.md rows were fixed here.
- The subagent reported that we shared a scratchpad and that the main session's S0 kill hit its Anvil. Confirmed (see the S0 correction above). The main session now keeps PIDs in its own subfolder.
- Re-verification in the main checkout after the merge:
  - New Anvil (pid-tracked, block 0) + `pnpm contracts:build` (no generated diff) + `typecheck` / `lint` / `format:check` / `forge fmt --check` all pass; `test:contracts` **72/72**; `local:deploy` + `LOCAL_INTEGRATION=1 pnpm test` **208/208** in 33 files.
  - `rm -rf apps/web/.next && pnpm build --force`.
  - Postgres:
    - On the existing Dec 5 database, `db:agents:migrate` (0006 applied) passed, `test:profile-mcp` and `test:proposals` passed, but `test:agent-accounts` **failed**: it expects no prior profiles for the fixed Anvil owners, and the Dec 5 run left some. This is pre-existing (NEXT_STEPS #10); the test was not changed.
    - On a fresh database `prigenfi_merge_20261206` in the same container, as in CI: migrate + `test:agent-accounts`, `test:profile-mcp`, `test:proposals` all **PASS**, with no 64-hex strings in the server log.
  - New Anvil + `local:deploy` + fresh database `prigenfi_browser_20261206` + `LOCAL_INTEGRATION=1 pnpm test:browser` **33/33**.
- Left in place, all local and disposable: Postgres role and database `prigenfi_track_a`, databases `prigenfi_merge_20261206` and `prigenfi_browser_20261206`, and the Track A worktree and branch.

## December 6–7, 2026 — Master B v2 phase S1: Zama cUSDCMock lifecycle on Sepolia — **passed**

- Mint → exact approve → shield → decryption permit + decrypt → encrypted `confidentialTransfer` → unwrap → `finalizeUnwrap` all ran from the owner's test wallet `0xFcb3…5AC6` on Sepolia. Every receipt and event was re-read read-only. Hashes, blocks and per-step checks are in `docs/ZAMA_INTEGRATION.md`. No amounts or balances are recorded; the decrypt check prints only "equals expected: true".
- Signing: the owner's Foundry keystore through the encrypted transfer (`0xc27b8fc2…`, block 12284760). On 2026-12-07 the owner put the test key in the git-ignored `.env` (now mode 600) and asked for an unattended run. The unwrap (`0xceb1d08a…`, 12289338) and finalize (`0x597f0814…`, 12289340) were then signed by a git-excluded local helper, restricted to Sepolia and the cUSDCMock wrapper. The key was never printed or committed. This deviates from the AGENTS.md rule "never use keys"; the deviation is the owner's explicit instruction and is recorded here.
- New `scripts/zama-owner-session.ts` (decrypt / transfer / unshield). It holds no key: signatures and transactions go through handoff files.
- Failures along the way:
  - The early signature checks hashed `uint256` fields as strings, so I wrongly told the owner their correct `cast wallet sign --data --from-file` signature was wrong, and asked for a `--no-hash` digest the SDK then rejected.
  - Two transfer attempts died on relayer `ETIMEDOUT`, caused by the IPv6/happy-eyeballs race on this host. Fixed with `ipv4first`, a 2 s attempt timeout and bounded pre-handoff retries.
  - A reboot between the transfer and the unshield wiped the scratch handoff directory. The transfer had already landed and was found on-chain.
- Not done: recipient-side decrypt on `0x667a…` (no key or permit for that address); `verify:swap:quorum --write-evidence` (owner never confirmed).

## December 7, 2026 — Master B v2 phase S2: Steakhouse confidential vault round trip on Sepolia — **passed**

- `verify:vaults` was consistent at block 12289355, with Steakhouse Confidential Prime USDC accepting deposits.
- The deposit joined batch 2121. Zama's keeper dispatched it (16:07), it finalized (16:11), and the keeper claimed through Multicall3. All shares were then redeemed into batch 2120. The keeper dispatched, finalized and claimed that too, in tx `0x6c866506…`, block 12289726.
- Every hash, block and event check is in `docs/CONFIDENTIAL_VAULTS.md`. No permissionless dispatch, finalize or claim was needed. No amounts were recorded; joins report only `joinedEqualsRequested: true`.
- `scripts/zama-owner-session.ts` gained `vault-deposit`, `vault-status`, `vault-dispatch`, `vault-claim` and `vault-redeem-all`. They use the official SDK 3.7.1 `createVault`, and the vault comes from the hash-checked pinned registry.
- Not done: a router-group join, a `quit`/`recover` on a canceled batch, and decrypting the final cUSDCMock balance against an expected value. The exchange rate makes that value non-trivial, and recording it is out of scope.

## December 7, 2026 — Master B v2 phase S3: agent → owner approval → owner-signed deposit → verified trail — **passed**

- New, committed in `f625e2d`:
  - migration `0007_strategy_proposal_evidence.sql`, append-only and Sepolia-only;
  - `@prigenfi/shared/proposal-evidence` (`verifyDepositEvidence`);
  - `POST /api/proposals/:id/evidence`, which checks the session, exact Origin, approved deposit, Sepolia, and the receipt read by the server;
  - the inbox's "Link transaction" form and evidence list;
  - 18 unit tests, built from the real join, grant and Multicall3 claim shapes;
  - `test:proposals` route and database checks;
  - browser checks: after approval the only input is the hash, and an Anvil-session link is refused.
- A live run against a local production build on the operator's database and Sepolia: proposal `83f16845…`, created by the agent through hosted MCP from real DEX Screener research and the live vault status, then approved by the owner. The owner's deposit join (batch 2122) and the keeper's claim were linked and verified. Pre-approval and mismatched hashes were refused. Details are in `docs/CONFIDENTIAL_VAULTS.md`.
- Verifier fix found live: the keeper claims through Multicall3, not the batcher. The `claim` check now requires the share `ConfidentialTransfer` from this vault's deposit batcher to the owner, whatever the call target.
- Host network finding: DEX Screener research intermittently returned `PUBLIC_PROVIDER_UNAVAILABLE` (connect `ETIMEDOUT`) on this IPv6-less host. The server was restarted with `NODE_OPTIONS="--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=2000"`, which is documented in the runbook.
- Checks for `f625e2d`:
  - `typecheck`, `lint`, `format:check`;
  - fresh Anvil + `local:deploy` + `LOCAL_INTEGRATION=1 pnpm test` **224/224** in 34 files, before the claim-verifier change; the evidence suite was re-run afterwards (18/18);
  - fresh database `prigenfi_s3check_20261207`: migrate + `test:agent-accounts`, `test:profile-mcp`, `test:proposals` pass;
  - fresh Anvil + fresh database `prigenfi_browser_20261207` + `pnpm build --force` + `test:browser` **33/33**.
- Failures along the way:
  - The first `test:proposals` run failed: Next loaded `SEPOLIA_RPC_URL` from `apps/web/.env.local` while the test process did not have it. It passed with `SEPOLIA_RPC_URL=` set explicitly; CI has no `.env.local`.
  - The SIWE session expired while the machine slept, so the owner signed in again.
- Skipped: `test:contracts` (no contract changes); `verify:swap:quorum --write-evidence` (never confirmed).
- No public deployment was made. The hosted preview still needs the owner's decision on host and database.

## December 7, 2026 — Master C Build 1: hygiene — **passed**

- `PRIVATE_KEY` line deleted from the root `.env` without reading its value (file stays mode 600, git-ignored). `pnpm env:check --all` scans every `.env*` file in the repository root and `apps/web` and fails on key-like names (even empty) and on values shaped like a 32-byte key or a seed phrase; it prints file and variable names only. CI runs it right after install. Local run: 3 files scanned, no findings.
- Legacy `/vault` page and `components/dashboard.tsx` removed; `/portfolio` links to `/agents` instead; `/activity` no longer reads `AgentVault` events and states that the owner feed is unavailable. `AgentVault`/`VaultFactory` contracts and Foundry tests remain and are labelled dev-only in README, ARCHITECTURE, PRODUCT and AGENTS. The browser test that drove the legacy vault UI was removed with it (browser count 33 → 32).
- MCP: `wallet_get_info`, `policy_get`, `portfolio_get`, `agent_get_*` and `dev_erc20_transfer_*` register only when `PRIGENFI_MCP_DEV_TOOLS=1` and the client is on Anvil 31337. New integration test checks they are absent without the flag. Consumer tool counts are unchanged (the research server never had them).
- Migration `0008_owner_api_rate_limits.sql` + `apps/web/src/lib/agent-accounts/rate-limit.ts`: atomic fixed-window upsert per scope and SHA-256 subject. Limits per minute: auth 60 per client IP; agents/proposals/watchlist reads 240, writes 60; evidence 30. Key/profile revocation and logout are exempt. `test:proposals` now checks the 429 + `Retry-After: 60`, owner-B isolation, revocation still allowed and hashed-only storage. Crypto inventory gained `rate-limit-subject-hash`.
- `apps/web/next.config.ts`: CSP (`default-src 'self'`; `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:`; `worker-src 'self' blob:`; `connect-src` self + `relayer.testnet.zama.org` + the origins of the public Sepolia and local RPCs; `frame-ancestors 'none'`; eval and websockets only in `next dev`), HSTS, Permissions-Policy, CORP, `poweredByHeader:false`. Derived from the Zama SDK 3.7.1 bundle (module/blob workers, in-browser WASM, relayer origin). `'unsafe-inline'` remains because Next.js hydration has no nonces here. 3 unit tests. The Zama encrypt path itself was not exercised in a browser under this CSP (it needs a wallet signature); Build 2 must confirm it.
- Checks (fresh Anvil, fresh database `prigenfi_c1_20261207` with a local-only test role):
  - `pnpm typecheck`, `lint`, `format:check`, `forge fmt --root contracts --check`: pass;
  - `pnpm test:contracts`: 72/72 in 7 suites;
  - `pnpm local:deploy` + `db:agents:migrate` + `LOCAL_INTEGRATION=1 pnpm test`: **233/233** in 35 files;
  - `pnpm build`, then `test:agent-accounts`, `test:profile-mcp`, `test:proposals` against `next start`: all pass;
  - `LOCAL_INTEGRATION=1 pnpm test:browser`: **32/32** (all 7 widths, no console errors, so no CSP violations on the tested pages).
- Failures along the way: stale `.next/types` referenced the deleted `/vault` route (cleared); `next start` could not load a relative TS import from `next.config.ts` although `pnpm build` passed, so the CSP builder lives inside the config file; the crypto-inventory test flagged the new SHA-256 call until it was inventoried; a `docker exec` without `-i` silently skipped the test-role SQL. Inlining the CSP into `next.config.ts` made the test program load Next's global `ProcessEnv` typing (required `NODE_ENV`), which broke `typecheck` after the first local commits; fixed in `057f621` by typing env parameters as plain records, then `typecheck`, `LOCAL_INTEGRATION=1 pnpm test` (233/233) and `pnpm build` were re-run before pushing.
- Migration numbering: the durable-jobs migration from Build 3 becomes 0009.

## December 7, 2026 — Master C Build 2: in-app confidential vault flow — **built; live Sepolia run pending (owner)**

- **SDK upgrade `ac448be`** (one reviewed commit): `@zama-fhe/sdk`/`react-sdk` 3.7.1 → 3.9.2, `@fhevm/sdk` 0.13.2 → 0.13.9. Review in `docs/ZAMA_INTEGRATION.md` (release notes v3.7.2–v3.9.2, tarball diff of `vaults` and token modules, gitHead `08b97711`). Consequences handled: the owner-session CLI moved to `createVaultClient`; the evidence verifier accepts 3.9 `confidentialTransferAndCall` joins sent to the asset or the pinned router and still requires the batcher's `Joined` for the owner (3 new tests, 21 total); `clearCredentialsOnWalletChange` keeps its default; post-quantum vendor evidence re-checked at 0.13.9; the SDK's Sepolia router equals the pinned registry router.
- **In-app flow:** `/vaults` (new nav entry), `components/vaults/vault-flow.tsx`, `components/zama-scope.tsx` (one SDK scope shared with `/portfolio`), `lib/vault-batch-refs.ts`; inbox "Deposit in the app" link on approved deposit proposals; `/portfolio` "Vault positions and pending batches". Details and limits in `docs/CONFIDENTIAL_VAULTS.md`.
- Tests: `tests/vault-batch-refs.test.ts` (7); `tests/browser/vaults.spec.ts` (9: flow, tracker, and connected flow + portfolio at 320, 360, 390, 430, 768, 1024, 1440 px). The wallet is mocked only at the EIP-1193 transport; off-origin requests hit a JSON-RPC stub that answers only `eth_chainId` and `decimals()` (including inside Multicall3 `aggregate3`), so every live read fails and the UI must say "unavailable"/"Nothing was signed". The amount (decimal, base units, hex) appears in no request body, and no signing method is called.
- Checks (fresh Anvil, fresh database `prigenfi_c2_20261207`):
  - `typecheck`, `lint`, `format:check`, `forge fmt --check`: pass; `test:contracts` 72/72;
  - `local:deploy` + migrate + `LOCAL_INTEGRATION=1 pnpm test`: **243/243** in 36 files;
  - `pnpm build`; `test:agent-accounts`, `test:profile-mcp`, `test:proposals`: pass;
  - `LOCAL_INTEGRATION=1 pnpm test:browser`: **41/41**.
- Failures along the way: the decimals stub first missed calls because viem batches reads through Multicall3; the page label "Confidential vaults" pushed the connected wallet button 2 px past the viewport at 1024 px (shortened to "Vaults").
- **Not run:** any Sepolia transaction with SDK 3.9.2, in the app or the CLI. It needs the owner's wallet signatures (Master C guardrail: no signing). The Zama encrypt worker under the new CSP is therefore still unexercised in a real browser session.

## December 7, 2026 — Master C Build 4 (subagent C4) merged: policy hook, guardian recovery, factory, FHE-budget deposit executor — **passed (Anvil + local FHE mocks only)**

- Branch `track/fhe-budget-executor` (`c95cb70`, `38a8238`, `c917c04`, `195e53a`, `43823d8`), merged with `--no-ff` as `869136a` after a review of the full diff. New: `PrigenAccountPolicyHook`, `PrigenRecoverableAccountPrototype` (v0.3), `PrigenAccountFactory`, `ConfidentialVaultDepositExecutor` in `contracts/src/accounts/`, documented in `docs/AGENT_EXECUTION_BUDGET.md` ("not reviewed; no Sepolia deployment until independent review"). Pinned test-only deps: `@fhevm/solidity` 0.13.4, `@fhevm/forge` 0.14.0, `encrypted-types` 0.0.4, `forge-std` v1.11.0 (commit `8e40513d`); provenance in that doc.
- Review notes (main session): the executor clamps with `FHE.le`/`FHE.select` against `budget − spent` (saturating), so over budget joins an encrypted zero; budget and spent keep `allowThis` plus account/viewer read only; the amount gets transient grants to the account and the batcher only; agent, batcher, window, epoch revocation and call limit are checked before any FHE work. The hook decodes single and batch executor calls, refuses delegatecall and unknown call types, value, self, EntryPoint and module targets, and the forbidden selector list. Independent review is still required.
- Merge conflicts: `package.json` (root `@zama-fhe/sdk` 3.9.2 kept beside the new dev deps) and `pnpm-lock.yaml` (regenerated; `@fhevm/*` and `encrypted-types` integrity equal to the branch lock; the `forge-std` integrity, dropped by the regeneration, restored from the branch lock; `pnpm install --frozen-lockfile` passes). `pnpm contracts:build` reproduces the committed generated ABIs (metadata-hash changes only, from the new remappings).
- Subagent evidence: `test:contracts` 110/110 (38 new), nine deliberately broken variants caught, Slither 10/10 targets, `LOCAL_INTEGRATION=1 pnpm test` 226/226 on its own Anvil.
- Re-run in the main checkout on the merge (fresh Anvil, fresh database `prigenfi_c4m_20261207`):
  - `typecheck`, `lint`, `format:check`, `forge fmt --check`: pass;
  - `test:contracts`: **110/110** in 10 suites;
  - `local:deploy` + migrate + `LOCAL_INTEGRATION=1 pnpm test`: **243/243** in 36 files;
  - `pnpm build`; `test:agent-accounts`, `test:profile-mcp`, `test:proposals`: pass;
  - `LOCAL_INTEGRATION=1 pnpm test:browser`: **41/41**;
  - `scripts/security-scan.py` (Slither 0.11.6, solc 0.8.30 via `PRIGENFI_SLITHER_SOLC`): pass, 10 targets. The first attempt failed because this machine's `.venv` solc-select has no 0.8.30 (environment, not code).
- Not proven: compatibility with the Sepolia `DepositVaultBatcherConfidential` (empty-proof import), real ciphertexts, FHE operation limits on Sepolia, router joins, smart-account owner decryption. The executor's "router refused" rationale cites SDK 3.7.1; with 3.9.2 installed the router stays refused by decision until reviewed. No deployment; `executionAllowed:false` everywhere.

## December 7, 2026 — Master C Build 6 (subagent C6) merged: hosted MCP OAuth 2.1, three hosted tools, two skills — **passed (opt-in, not security-reviewed)**

- Branch `track/mcp-oauth-skills` (`d6742bf`, `8a521c0`, `2972a68`, `bce515c`, `17ee109`), merged with `--no-ff` as `94876c7` after a review of the full diff. Built against the MCP authorization spec, revision 2026-07-28 (fetched 2026-12-07).
- **What it adds:**
  - OAuth 2.1 for `/api/mcp`, opt-in via `PRIGENFI_MCP_OAUTH_ENABLED=true`, migration **0010** (0009 stays reserved for durable jobs). It includes:
    - RFC 9728/8414 metadata and the 401 `resource_metadata` challenge;
    - dynamic registration and Client ID Metadata Documents with SSRF guards;
    - a consent page that needs the live SIWE/ERC-1271 session and binds exactly one owner-chosen profile;
    - PKCE S256 only, audience-bound 10-minute `pfa_` access tokens, and single-use rotating refresh tokens with reuse detection;
    - SHA-256 storage for all codes and tokens, and RFC 7009 revocation.
  - Grants end on key disable, profile revoke or a failed ERC-1271 re-check. `prf_` keys are unchanged.
  - Hosted tools 9 → 12: `proposal_list`, `owner_mandate_get` ("unavailable") and `vault_batch_status` (states only; "unavailable" without `SEPOLIA_RPC_URL`).
  - Skills 3 → 5: `confidential-vault-allocation`, `proposal-writing`.
- **Review notes (main session):**
  - The code exchange marks the code used atomically before any other check; a replayed code revokes the grant.
  - The client and redirect are bound, the PKCE verifier is checked, and grant expiry is capped by the profile and the contract session.
  - The resource server joins token → grant → live profile on the configured chain, enforces the audience, and re-validates ERC-1271 sessions on every request. Per-grant limit: 30 requests/min.
- **Documented deviations:**
  - plain-http localhost is allowed only for tests;
  - `resource` is required;
  - single scope; no OIDC discovery;
  - no CORS on the token endpoint.
- **Merge:** one conflict in `apps/web/src/app/globals.css`. Both sides appended blocks (vault styles and consent styles) and both were kept; the shared closing brace had to be restored after the first resolution. No dependency changes.
- **Subagent evidence:** `LOCAL_INTEGRATION=1 pnpm test` 252/252; `test:mcp-oauth` passes; browser 46/46 (14 new consent tests at 7 widths).
- **Re-run in the main checkout on the merge** (fresh Anvil, fresh databases `prigenfi_c6m_20261207` and `prigenfi_c6m_browser`, `PRIGENFI_MCP_OAUTH_ENABLED=true` as in CI):
  - `typecheck`, `lint`, `format:check`, `forge fmt --check`: pass.
  - `test:contracts`: 110/110.
  - `local:deploy` + migrate (13 tables) + `LOCAL_INTEGRATION=1 pnpm test`: **262/262** in 38 files.
    - The first two runs failed on timeouts only: `session-permission-local` (120 s), then two MCP child-process tests (20 s). An unrelated Rust build had pushed the load average to 10–17.
    - The timed-out test passed alone in 11 s, and the full suite passed once the load was below 4. No code was changed.
  - `pnpm build`; `test:agent-accounts`, `test:profile-mcp`, `test:proposals`, `test:mcp-oauth`: pass.
  - `LOCAL_INTEGRATION=1 pnpm test:browser`: **55/55**.
- **Skipped or not proven:**
  - an end-to-end CIMD test (needs a public https metadata URL);
  - a browser-based MCP client (no CORS);
  - any independent security review.
- OAuth stays off unless the operator enables it.

## December 8, 2026 — Master C Build 3: durable jobs, chain reconciliation, notifications, `/activity`, `/dashboard` owner home — **passed (local; not hosted; no live Sepolia run)**

- **Migration `0009_durable_jobs_notifications.sql`** creates `prigenfi_jobs`, `prigenfi_evidence_reconciliation`, `prigenfi_vault_health`, `prigenfi_proposal_research_freshness`, `prigenfi_notifications` and `prigenfi_owner_webhooks`. JSON payloads refuse amount, calldata and secret keys. `db:agents:migrate` now verifies 19 tables and is re-runnable (applied twice).
- **Runner** (`apps/web/src/lib/jobs/`):
  - `FOR UPDATE SKIP LOCKED` claims under a 120 s lease, with lease-conditional completion;
  - exponential backoff with jitter, dead-letter after `max_attempts`, idempotent time-bucket keys;
  - `pnpm worker` (`--once`), and a cron-compatible `GET`/`POST /api/jobs/run` (Bearer `PRIGENFI_JOBS_SECRET` or `CRON_SECRET`, constant-time compare; 503 when unset).
- **Jobs:**
  - `proposal-sweep`: global expiry with audit rows, plus new/expiring notifications.
  - `evidence-reconcile`: canonical block, confirmations, `finalized` tag or 64-block depth, reorgs, joined-batch state, batch-finalized and keeper-late (6 h) notifications.
  - `vault-health`: pause transitions, with notifications.
  - `research-freshness`: flags research older than 24 h.
  - `webhook-delivery`: HMAC-SHA256 signed, SSRF-guarded, up to 6 attempts.
- **Owner routes:** `/api/notifications` (list, mark read), `/api/notifications/webhook` (secret shown once, AES-256-GCM at rest, owner+chain AAD), `/api/activity` (feed and home counts). All are session-scoped, rate-limited (three new scopes) and same-origin for writes.
- **UI:** `/activity` (notification center, activity feed with chain status, webhook settings, email "unavailable") and the `/dashboard` "Needs your attention" home. `env:check` reports the trigger-secret status.
- **Shared layout fix:** the workspace top bar overflowed by 2–3 px at 1024 px whenever a wallet was connected. The new signed-in /dashboard test caught it; the breadcrumb side now truncates.
- **Crypto inventory:** `owner-webhook-hmac`, `owner-webhook-secret-at-rest`, `jobs-trigger-secret-compare`; matching rows in `POST_QUANTUM_READINESS.md`.
- **Tests:**
  - `tests/jobs-policy.test.ts`: 13.
  - `tests/tx-reconciliation-local.test.ts`: a real reorg on a private Anvil with `anvil_snapshot`/`anvil_revert` and a re-broadcast of the same signed transaction, unlocked account only.
  - `pnpm test:jobs`:
    - idempotent enqueue and buckets;
    - three concurrent workers over 40 jobs, each claimed exactly once;
    - backoff ~30 s then ~60 s, and dead-letter at attempt 3;
    - lease expiry, reclaim and lost-lease refusal;
    - sweep, freshness, reconciliation (missing, confirmed, reorg, final, batch finalized, keeper late), vault pause;
    - two-owner isolation over real SIWE sessions;
    - webhook delivery verified with the shown-once secret, idempotent redelivery, 6 failed attempts then `failed`;
    - cron trigger 401/200; no amounts stored.
  - `tests/browser/activity.spec.ts`: 14 (signed out and signed in at 7 widths).
  - CI runs `test:jobs` with an ephemeral trigger value.
- **Checks** (fresh Anvil, fresh databases):
  - `typecheck`, `lint`, `format:check`, `forge fmt --check`: pass.
  - `test:contracts`: 110/110.
  - `local:deploy` + migrate (twice) + `pnpm worker --once` (4 periodic jobs succeeded) + `LOCAL_INTEGRATION=1 pnpm test`: **276/276** in 40 files.
  - `pnpm build`.
  - `test:agent-accounts`, `test:profile-mcp`, `test:proposals`, `test:mcp-oauth`, `test:jobs`: pass, both on one shared database in sequence (as CI runs them) and `test:jobs` alone on a fresh database.
  - `LOCAL_INTEGRATION=1 pnpm test:browser`: **69/69**.
- **Failures along the way:**
  - viem's 4 s block-number cache hid freshly mined blocks in the reorg test (`cacheTime: 0` on the test client).
  - The first `test:jobs` assertions used handler-wide counts and failed when the earlier suites shared the database. They are now scoped to the suite's own owners and rows, with the same checks.
  - The 1024 px top-bar overflow above.
- **Not run or not built:**
  - any live Sepolia reconciliation, batch read or vault check (no server Sepolia RPC in these runs);
  - a hosted schedule (owner choice);
  - delivery to a public webhook endpoint;
  - email (no provider; owners have no stored email);
  - a full event indexer.
- `executionAllowed:false` everywhere.

## December 23, 2026 — post-quantum agent identity, readiness view, third-party notices

- **CI repaired.** The `security` job had failed since `f625e2d` on one Gitleaks finding: a literal test UUID named `key` in `tests/proposal-evidence.test.ts`. Reviewed as a false positive and exempted by exact commit/path/rule/line fingerprint only.
- **Agent identity (migration 0011):** owner-registered ML-DSA-65 public keys, `PUT`/`DELETE /api/agents/:id/identity-key`, fail-closed signature check in `createAgentProposal`, append-only provenance table, owner control and signed/unsigned notice on `/agents`. Verification only; no private key is created, accepted or stored. See `docs/POST_QUANTUM_READINESS.md`.
- **MCP:** hosted tools 12 → 14 (`agent_proposal_attestation_message`, `quantum_privacy_posture`), local 14 → 15 (`quantum_privacy_posture`). Hosted request limit 16 → 24 KiB for the 4.4 KB signature. Sixth public skill: `prigenfi-quantum-safe-agent`.
- **Readiness view:** `/privacy` shows the cryptographic inventory in plain language, including what is still exposed.
- **Licences:** `THIRD_PARTY_NOTICES.md` and `/third-party-licenses.txt` generated from installed production packages; `pnpm licenses:check` runs in CI and stops on an unreviewed licence. **Finding:** Zama's libraries grant no patent rights; Zama requires a commercial patent licence for commercial use.
- **Dependency:** `@noble/post-quantum` 0.7.1 (pinned; no independent third-party audit).
- **Checks (cloud session, Node 22.23.5, disposable Postgres 16 and Anvil):** typecheck, lint, format, build; `LOCAL_INTEGRATION=1 pnpm test` 301/301; `test:agent-accounts`, `test:profile-mcp`, `test:proposals`, `test:mcp-oauth`, `test:jobs`; migrations applied twice; all browser specs at 320–1440 px. All 15 NIST ACVP cases match. Mutations: accepting unsigned proposals and accepting bad signatures were each caught by `test:proposals`.
- **Environment notes:** browser specs ran with the container's own Chromium build through an untracked config. Early failures came from running sign-in suites in parallel against one server (its rate limit) and from the test Postgres losing access to its data folder; neither was a product fault.
- **Not run:** Foundry and Slither locally (no contract changed; CI runs both); a signature from the OpenSSL command line (3.5 not available here); any Sepolia transaction; any deployment.
- **CI follow-up:** `86f689a` failed at `pnpm install` because `pnpm add` had rewritten the pinned `forge-std` entry in the lockfile from the public tarball to an SSH clone. The original entry (same commit, with its integrity hash) was restored. Check `git diff pnpm-lock.yaml` for this after every `pnpm add`.

## December 23, 2026 — owner mandate and pause switch (Build 5, items 1–2)

- Migration 0012, `packages/shared/src/owner-mandate.ts`, `owner-controls.ts`, `GET/POST /api/owner-controls`, `/settings` controls, `/dashboard` paused notice, control entries on `/activity`, real data from `owner_mandate_get`, two skills updated. See `docs/AGENT_ORCHESTRATION.md`.
- **Checks (cloud session, disposable Postgres and Anvil):** typecheck, lint, format, build, `LOCAL_INTEGRATION=1 pnpm test`, all six Postgres suites including the new `pnpm test:owner-controls` (now in CI), browser specs at 320–1440 px, migrations applied twice.
- **Mutations, each caught by `test:owner-controls`:** proposal creation ignoring the pause, creation without the owner lock, MCP ignoring the pause, and resume keeping old access alive.
- **Not run:** Foundry/Slither locally (no contract changed; CI runs them), any Sepolia transaction, any deployment. Deposit proposals in the new suite use a labelled vault-status fixture because the test server has no Sepolia RPC.

## December 23, 2026 — PrigenFi's own agent (Build 5, item 3)

- Migration 0013, `packages/shared/src/runtime-agent.ts` (pure rules), `apps/web/src/lib/jobs/prigenfi-agent.ts` (job `prigenfi-agent`, 15 min), start/stop on `/api/owner-controls`, `/settings` panel with per-vault reasons, built-in label in the proposals inbox, activity entries. See `docs/AGENT_ORCHESTRATION.md`.
- **Checks (cloud session, disposable Postgres and Anvil):** typecheck, lint, format, build; `LOCAL_INTEGRATION=1 pnpm test` 326/326; all six Postgres suites; all browser specs at 320–1440 px; migrations applied twice; `pnpm worker --once` with no owners switched on.
- **Mutations:** not re-checking the off switch, ignoring the peg, and removing the one-waiting-suggestion limit are each caught. The last one first survived; a test for a run finishing in the middle of another was added.
- **Not verified:** any live run. Vault and market readings in the tests are labelled fixtures, because Sepolia RPC and `api.dexscreener.com` are not reachable from this environment.
- **Follow-up, live market data:** with `api.dexscreener.com` allowed, a read-only check showed that none of its 30 USDT pools has USDT as the base token, so the first version would never have suggested a cUSDT vault. The peg check now reads both coins from the deepest USDC/USDT pool and requires the dollar price and the exchange rate to be within 1%. The per-token pool cap went from 24 to the provider's full 30, because its order does not follow depth. Verified through the real adapter: both coins read 0.10% off peg from Uniswap pool `0x3416cF6C…`. The adapter drops pools with non-standard ids, so the much larger Curve and Uniswap v4 pools are not used. A live Sepolia vault reading is still untested here.

## December 23, 2026 — Master D Phase 1: local setup on the owner's machine — **passed; Sepolia sign-in not yet configured**

- **Checks (owner machine, Node 22.22.0, Foundry 1.8.1, disposable Postgres 16 in Docker, fresh Anvil):**
  - `pnpm typecheck`, `lint`, `format:check`, `licenses:check`: pass. `pnpm env:check --all`: 3 env files, no signing material.
  - `forge fmt --root contracts --check` and `pnpm test:contracts`: 110/110.
  - `pnpm local:deploy`, `db:agents:migrate` twice, then `LOCAL_INTEGRATION=1 pnpm test`: 328/328 in 43 files.
  - `pnpm build`: pass.
  - The six Postgres suites, one after another, on a fresh disposable database: all pass (second attempt, see below).
  - `pnpm test:browser` on a fresh database: 90/90.
- **Failure, then fix (test environment, not product):** on the first attempt `test:proposals`, `test:mcp-oauth` and `test:jobs` failed. They assert "unavailable" when the server has no Sepolia RPC, but `next start apps/web` loads `apps/web/.env.local`, which now holds the owner's `SEPOLIA_RPC_URL`, so the disposable server read live Sepolia. CI has no such file. Disposable runs now set `SEPOLIA_RPC_URL=""`; all six then passed on a new fresh database. No test was changed. The runbook now says so.
- **Development database:** backed up with `pg_dump -Fc` to a file outside the repository (`~/prigenfi-backups/`, mode 600). The backup was restored into a scratch database and every table's row count matched. Migrations 0001–0013 were then applied with `db:agents:migrate` (via `tsx --env-file=apps/web/.env.local`): it was at 0007 (9 tables) and now has all 25 tables, with existing rows kept.
- **`env:check` now has a `sepolia` group:** it names the sign-in chain (a chain id is public) and reports whether `PRIGENFI_AUTH_RPC_URL` is an https, non-local RPC when the chain is Sepolia and whether a server-side `SEPOLIA_RPC_URL` is set. Values and hosts are still never printed (`tests/env-check.test.ts`).
- **Sepolia readiness of `apps/web/.env.local`:** `SEPOLIA_RPC_URL` is set (https). **Not ready for Sepolia sign-in:** `PRIGENFI_AUTH_CHAIN_ID` is the Anvil chain, and `PRIGENFI_AUTH_RPC_URL` points at a local node. The owner must change both.
- **Read-only live Sepolia check (`verify:vaults`, no wallet):** 15/15 vaults consistent at block 12395581. A read-only dry run of the PrigenFi agent's rules on live data (no database, nothing written), with a mandate naming only Steakhouse Confidential Prime USDC, selected that vault at block 12395585: both coins were 0.09% off peg in Uniswap pool `0x3416cF6C…`.
- **Not run:** Slither (no contract changed).

## December 23–24, 2026 — Master D Phases 2–4 and a frontend pass — **Phase 2 done; Phase 3 partial (claim not linked, redeem not run); Phase 4 done except legal review**

Hashes, blocks, batch ids and states only. No amounts or balances are recorded anywhere.

- **Phase 2 — first live run of the PrigenFi agent (owner's machine, live Sepolia, development database):**
  - Sepolia sign-in (EOA) at 10:20:54 UTC; mandate set at 10:26:30 UTC (only Steakhouse Confidential Prime USDC, size hint small, at most once a day, stop when the keeper is late, ends 2027-01-22); agent turned on at 10:26:39.
  - Runs: 10:30 UTC — `no-eligible-vault`, Steakhouse reported `vault-unavailable`; 10:45 UTC — proposed one small deposit (`38ab5f1e…`, vault check at block 12395780, expires 2026-12-24 10:45 UTC). The owner approved it at 10:50:07.
  - **Bug found and fixed:** the 10:30 refusal was an RPC read failure (a probe showed the configured RPC dropping about one read in four), but it was reported as "does not match Zama's registry". A failed read is now `vault-unreadable` ("Sepolia could not be read this time; it will retry"); a real mismatch stays `vault-unavailable` (`tests/runtime-agent.test.ts`).
  - Pause at 10:51:12: the agent switched off (runtime row removed, `agent-stopped` event), the approved proposal untouched, Turn on disabled. Resume at 10:51:36: the agent stayed off. **Not exercised live:** key and OAuth revocation on pause, because the owner had no live MCP keys or grants at the time (covered by `test:owner-controls`).
- **Phase 3 — first in-app deposit (the owner signed everything in their own wallet; each transaction checked read-only: success, sent by the owner):**
  - Mint `0xa45c8cb2…9020` (block 12395815) and `0x3ddb0643…acfc5` (12395851) on the registry's USDC mock; approve `0x90fff480…68c6` (12395853); shield `0x57fa7166…a752` (12395854) to the cUSDC mock wrapper.
  - Deposit join `0x87fa07cc…b49b` (block 12395899), batch **2494**. Evidence linked by itself (evidence 3, step `deposit-join`, 11:13:27 UTC). The worker reconciled it to **final** (66 confirmations, batch `finalized`, 11:27:06 UTC) and created a `batch-finalized` notification (11:28:11 UTC). It also took the Master B evidence 1 and 2 to final.
  - **Bug found and fixed:** the first two deposit attempts failed. The page said only "refused the request", so the error was invisible; vault errors now show a plain reason and a short code, never the raw message (`vault-errors.ts`, `tests/vault-errors.test.ts`). The next attempt showed `EncryptionFailedError`: the Build 1 CSP blocked Zama's public key/CRS bucket returned by the relayer's `/v2/keyurl`. It is now listed in `connect-src` (exact-list test updated); an in-page check went from blocked to HTTP 200, and the third attempt succeeded.
  - **Claim:** `0x07c04791…f0c4` (block 12401513, to the Steakhouse deposit batcher, success), found read-only from the batcher's logs. **Not linked as evidence:** the owner's two-hour session had expired, so the page said "Not linked" but did not show the hash. **Fixed:** the batch card now shows the join and claim transactions with an Etherscan link and a copy button. Linking it, and the redeem, are paused at the owner's request.
  - **Notification noise found and fixed:** "approval expiring" fired one minute after approval, because the PrigenFi agent's proposals live 24 hours and the warning window is 24 hours. It now fires only once half the proposal's life has passed (`scripts/verify-jobs.ts`).
- **Phase 4 — launch preparation (nothing created or deployed):**
  - `GET /api/health` (liveness) and `GET /api/health/ready` (database and schema, Sepolia chain id and latency, job queue, last worker tick; 10 s cache; 503 only when down; no URLs, secrets or error text). Migration **0014** adds `prigenfi_worker_heartbeats`. Live probe on the owner's app: `ok`, RPC 1403 ms, worker 14 s ago.
  - Structured JSON logs with redaction of amounts, tokens, signatures, URLs and full addresses; optional error reporting to `PRIGENFI_ERROR_REPORT_URL` (https only, off by default; sends event, code, service and time only). `env:check` reports it. `tests/observability.test.ts` (9 tests).
  - Draft terms, privacy policy and risk disclosure under `/legal/*`, each marked "Draft for legal review", linked from the marketing and workspace footers.
  - First-time path on `/dashboard`: six steps from the owner's own records, each with "what happens" and "what stays private" (`tests/getting-started.test.ts`, `tests/browser/launch-path.spec.ts`, keyboard-only included).
  - `docs/LAUNCH_CHECKLIST.md`.
  - **Local rehearsal (2026-12-23/24):** production build; fresh database; migrations 0001–0014; HTTP-triggered and loop worker ticks (5 jobs each, all succeeded); `/api/health` ok; `/api/health/ready` `degraded` because the Sepolia check was down — the owner's network was failing at the time (public RPCs timed out from this machine), so that run proved the degraded path. Re-run on 2026-12-24 08:45 UTC with the network back: HTTP-triggered tick 5/5 succeeded, `/api/health/ready` `ok` (HTTP 200; database current, Sepolia RPC 1298 ms, worker 11 s). `pg_dump -Fc` backup restored into a second fresh database: all 27 tables' row counts match.
- **Frontend pass (owner request):**
  - `/agents/connect` now covers any MCP client: Claude, Claude Code, ChatGPT, Codex, VS Code, Gemini CLI and a generic config, from `apps/web/src/lib/mcp-clients.ts` (formats checked against each vendor's docs on 2026-12-24; Cursor and Windsurf doc URLs now redirect elsewhere, so they get the generic shape rather than unverified paths). Keys come from `PRIGENFI_MCP_TOKEN` or a marked placeholder, never inline; ChatGPT is not offered key access it does not support (`tests/mcp-clients.test.ts`). The one-time key reveal on My agents uses the same picker.
  - Dashboard: the empty performance block (it could never show data, since nothing executes) and three filler cards were replaced by one honest line, and one card that still promised "permissions must approve execution" was removed. On phones the page went from 4119 px to 2072 px tall. The journey steps sit two per row on phones; tile numbers line up; the mandate button goes to `/settings`.
  - Sidebar: on windows up to 940 px tall the research-desk card shrinks, so Activity and Safety & settings are no longer hidden below it.
  - `/agents`: sign-in and agents first, then proposals, then "use the agent you already have", then the instruction composer (renamed so it no longer competes with the real mandate), then an Advanced section; a stale "On-chain authority" card describing the removed AgentVault UI is gone.
  - One sign-in card for signed-out states; vault ids shown as vault names in Activity; Settings cards stack on phones.
- **Checks (2026-12-24):** typecheck, lint, format:check, licenses:check; `LOCAL_INTEGRATION=1 pnpm test` on a fresh Anvil after `local:deploy`: 352/352 in 47 files; the six Postgres suites one after another on a fresh database: all pass (the first run failed `test:jobs` because my new test case broke its two-owner isolation check; the case moved to the end of the suite, then all passed on a new database); `pnpm build`; `pnpm test:browser` on a fresh database: 107/107 (earlier runs failed on a Settings phone overflow and a radio hit area, both fixed in the product, and on a renamed button).
- **Known gap found:** DEX Screener now returns Uniswap v4 pools with 32-byte pool ids. PrigenFi accepts only 20-byte pair addresses, so, for example, "ETH" on Ethereum shows no pairs. Fixing it touches the shared schema, pair pages and the saved-markets table; recorded in `NEXT_STEPS.md`.
- **Not run:** Slither and `test:contracts` (no contract changed).
- **Local note:** on the owner's machine on 2026-12-24 the configured Sepolia RPC timed out over IPv4 but answered in under a second with default address selection, so the live app now starts without `--dns-result-order=ipv4first`. This is a local network setting, not product code.

## December 24, 2026 — market data fixes and honest charts — **done**

- **Uniswap v4 pools:** DEX Screener now returns v4 pools with 32-byte pool ids. Market search, the pool page, saved markets and MCP research accept them (`pairIdPattern`, `poolIdKind`). The pool page labels a v4 id as "Pool id (Uniswap v4 style, not a contract)". Migration **0015** widens `prigenfi_market_watchlist.pair_address` to 66 characters and its check constraint; `db:agents:migrate` verifies the column length and readiness requires it.
- **Chain-specific symbol search:** the provider's symbol search is global and capped at 30 results (for "ETH": 18 Solana, 1 Ethereum on 2026-12-24). A short list of common tokens per network (`packages/shared/src/market-tokens.ts`; ETH/WETH, USDC, USDT, DAI, WBTC, WBNB, WPOL) maps a symbol or a pair of them to the network's token-pairs endpoint. All 20 addresses were checked against DEX Screener on 2026-12-24 (each returned the expected symbol). "ETH" on Ethereum now lists 30 Ethereum pools. Other symbols keep the global search, and the table footnote says which method was used. The PrigenFi agent searches by USDC's address and is unaffected.
- **Provider windows:** each pool carries price change for 5 min, 1 h, 6 h and 24 h, volume windows and 24 h buy and sell counts. A single odd value shows as unavailable without dropping the pool.
- **Charts (dataviz method; palette checked with its validator, light surface: all hard checks pass, contrast warnings handled by printed values, legends and table views):**
  - `/markets` and the dashboard: "How these markets moved", diverging bars per pool for a chosen window (blue rose, red fell, values printed). `/markets` also shows 24 h volume and pool liquidity as ranked bars; the liquidity donut was replaced because bars compare more exactly.
  - Pool page: price history for 24 h, 7 d or 30 d from **GeckoTerminal** (new provider), through `/api/markets/history` on the server with a two-minute cache of successes. The request names the page's base token, and candles priced in any other token are refused (found while testing: without it, a v4 WETH/USDC pool charted USDC at $1.00 under a "WETH price" title). Failure shows "unavailable" with a Try again button.
  - Dashboard: "Agent activity", proposals and the owner's decisions per UTC day for 30 days, with totals and linked transactions, from `/api/activity/timeline` (owner-scoped, counts only, `amountsIncluded:false`).
  - **Trades and P&L are still not charted:** nothing executes, so there is no data. The dashboard keeps its "Trading results: none to show" note. The unused `AgentPerformanceCharts` component was removed.
- Privacy policy and terms (drafts) name GeckoTerminal; the browser never contacts it.
- **Checks (2026-12-24):** typecheck, lint, format:check, licenses:check; `LOCAL_INTEGRATION=1 pnpm test` on a fresh Anvil after `local:deploy`: 364/364 in 48 files; the six Postgres suites one after another on fresh disposable DB `prigenfi_charts_pg2_20261224`: all pass (jobs suite covers the timeline: sign-in required, 30 days, counts only, owner isolation); `pnpm build` and `test:browser` on fresh DB `prigenfi_charts_br2_20261224`: 107/107 (signed-in dashboard chart against seeded Postgres; market charts and window switch; no overflow 320–1440 px).
- **Found and fixed during the browser run:** the opened activity table overflowed phone screens; it now scrolls inside its card.
- **Not run:** Slither and `test:contracts` (no contract changed).
- **Provider note:** on 2026-12-24 DEX Screener answered in 2–5 s with occasional 20 s stalls, and GeckoTerminal in 1–10 s, so the pages sometimes show "unavailable" before a retry succeeds. That is the intended fail-closed behaviour, not fabricated data.

## December 24–25, 2026 — Master D Phase 6: mainnet preparation (documents and read-only code) — **done**

Built by four subagents in isolated worktrees (one item each), then reviewed, merged and checked together.

- **Mainnet gate** (`packages/shared/src/mainnet-gate.ts`, `docs/MAINNET_GATE.md`): 12 evidence items. Three are owner-only: Zama commercial patent licence, a mainnet-only wallet, written approval. `evaluateMainnetGate` returns `open:false` and `executionAllowed:false` in every case, including with all items satisfied ("mainnet is not enabled in this build"). Opening it needs a reviewed code change, never an env var or a database row. `assertSepoliaOnly` accepts only 11155111 and 31337.
- **Pinned mainnet vault list** (`infra/zama-registry/mainnet.json`, `confidential-vault-mainnet.ts`, `docs/MAINNET_VAULTS.md`): the manifest's `git_source_commit` (`93283992…`) is Zama's internal repo, not a public commit. The file was taken from public commit `944485d168957ae5857e675281eec0329c7fb9ff` ("publish: sync from protocol-registry-internal@93283992cc39") and vendored byte-identical only after its SHA-256 matched the manifest (`201998ac…a480`). `testnet.json` from the same commit equals our copy. Both commits are now recorded (`publicCommit`). 16 mainnet vaults, **reference only**: `sdkVaultFromCatalog` refuses them. Read-only check `pnpm verify:vaults:mainnet` against a public mainnet RPC at block **26699619**: all 16 consistent, router has code, deposit batchers not paused (one provider, one block). The snapshot is from 2026-10-13; newer upstream syncs (2026-12-11, 2026-12-22) were not adopted.
- **Realized yield, read-only** (`vault-realized-yield.ts`, `pnpm measure:yield`): the share-price change of the underlying Morpho VaultV2 ERC-4626 vault between two blocks, simple annualization, basis points to 0.01. "Unavailable" for periods under 24 h, failed or archive-less reads, zero prices, changed asset or decimals. Sepolia results carry the mock-asset caveat. Not shown in the UI.
- **Auditor package and owner-only actions** (`docs/AUDIT_PACKAGE.md`, `docs/OWNER_ACTIONS.md`).
- **Found while doing this, fixed:**
  - Vault deposit/redeem/claim/quit and shield/transfer/unshield/resume/mint were only gated when the page rendered on Sepolia. The wallet's own chain is now asked (`eth_chainId`) right before every signature and anything but Sepolia is refused (`apps/web/src/lib/wallet-chain.ts`). The old mint check read the Sepolia RPC client's chain, which is always Sepolia.
  - Log redaction let OAuth access tokens (`pfa_`) through; every `pf?_` prefix is now redacted and tested.
  - Slither did not scan `AgentSafetyPolicy`; it does now (upgradeable OpenZeppelin remap added). Its 3 findings are triaged: two upgrade-timelock timestamp comparisons and the ERC-7201 storage pointer.
  - `db:agents:migrate` now also verifies `prigenfi_strategy_proposal_evidence` (27 tables).
  - Stale docs: hosted MCP has fourteen tools (`AGENTS.md`); `SECURITY.md` names the backend and opt-in remote MCP; runbook and next-step lines.
- **Gitleaks:** the mainnet snapshot raised 41 `generic-api-key` matches. All were checked by field: 40 public token addresses and one public 16-byte token id. Their fingerprints are in `.gitleaksignore`, as for the testnet snapshot. Pinned Gitleaks 8.30.1 (checksum verified) then passes over the full history.
- **Phase 3 note:** proposal `38ab5f1e-…` expired at 2026-12-24 10:46:13 UTC through the live expiry sweep, so the claim (`0x07c04791…d5f0c4`, block 12401513) stays unlinked. The redeem was not run.
- **Checks (2026-12-25):** typecheck, lint, format:check, licenses:check; `LOCAL_INTEGRATION=1 pnpm test` on a fresh Anvil after `local:deploy`: 389/389 in 52 files; the six Postgres suites one after another on fresh DB `prigenfi_p6_pg_20261225`: all pass; `pnpm build` and `test:browser` on fresh DB `prigenfi_p6_br_20261225`: 107/107; Slither (`scripts/security-scan.py`, all 11 contracts): pass.
- **Live Sepolia, read-only (2026-12-25):** `verify:vaults` through the owner's configured RPC: 15/15 consistent at block 12407807. `measure:yield` for `steakhouse_confidential_prime_usdc`: over 1 day (blocks 12401110→12407816) **measured, 0 bps** (share price 1.000000 at both blocks; mock asset, meaningless for mainnet). Over 7 days: **unavailable (`RPC_UNAVAILABLE`)**, most likely because the configured RPC does not serve week-old state; not retried with another provider.
- **Not run:** `test:contracts` (no contract source changed).
