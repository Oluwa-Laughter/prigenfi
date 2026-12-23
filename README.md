<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/prigenfi-wordmark-dark.svg">
    <img src=".github/assets/prigenfi-wordmark-light.svg" alt="PrigenFi" width="300">
  </picture>
</p>

<p align="center">
  <strong>Confidential DeFi, run by your AI agents and governed by you.</strong>
</p>

<p align="center">
  <a href="https://github.com/Oluwa-Laughter/prigenfi/actions/workflows/ci.yml"><img src="https://github.com/Oluwa-Laughter/prigenfi/actions/workflows/ci.yml/badge.svg?branch=main" alt="Engineering checks"></a>
  <img src="https://img.shields.io/badge/network-Ethereum%20Sepolia%20testnet-6f56df" alt="Network: Ethereum Sepolia testnet">
  <img src="https://img.shields.io/badge/privacy-Zama%20FHE-211d40" alt="Privacy: Zama FHE">
</p>

---

PrigenFi is a privacy-preserving, agent-native DeFi product built on [Zama](https://www.zama.org)'s fully homomorphic encryption (FHE). Your AI agent researches markets and proposes strategies. You stay in control: you approve every move, your balances and amounts stay encrypted on-chain, and you can pause or revoke the agent at any time.

> **Status: testnet preview on Ethereum Sepolia, not yet publicly hosted.** Assets are test tokens with no real value. PrigenFi is not yet available on mainnet, and nothing here is investment advice. Returns are never guaranteed.

## Why PrigenFi

On a public blockchain, everyone can see how much you hold, what you deposit and where you move it. An AI agent working for you makes that worse: its strategy becomes a public trail anyone can copy or trade against.

PrigenFi keeps the money side of your agent's work confidential:

- **Encrypted balances and amounts.** Confidential tokens (ERC-7984) keep your balances and the amounts you move encrypted on-chain. Only you can decrypt them, in your own browser.
- **Agents propose, you decide.** An agent can research and send you a proposal. It cannot hold your keys or spend your funds on its own.
- **No public fallback, ever.** If a confidential route is not available, PrigenFi does not quietly fall back to a public swap. The action simply does not happen.

## How it works

1. **Sign in with your wallet.** Standard wallets and smart-contract wallets are supported (Sign-In with Ethereum, ERC-1271).
2. **Connect your agent.** Use any MCP-compatible AI client. PrigenFi gives it research tools and a narrow, revocable access key, or OAuth sign-in. It never gets signing or spending tools.
3. **Your agent researches.** It reads live, source-attributed market data and the live status of Zama's confidential yield vaults.
4. **It sends you a proposal.** For example: "deposit into the Steakhouse Confidential Prime USDC vault", with its research, risks and an expiry. A proposal never contains an amount.
5. **You approve and sign.** You choose the amount privately in your browser, and sign the encrypted deposit with your own wallet. PrigenFi re-checks the vault right before you sign.
6. **PrigenFi tracks it.** The deposit settles in a batch. PrigenFi follows it to completion, links the transactions to the proposal, and notifies you, without ever storing an amount.

## What you can do today (Sepolia testnet)

| Area                            | What it does                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Confidential vaults**         | Deposit confidential test USDC/USDT into Zama confidential vaults (Steakhouse, Wintermute, Gauntlet, RockawayX and others), track each batch, claim and redeem. |
| **Confidential tokens**         | Shield test tokens into confidential tokens, decrypt your own balance, send privately and unshield.                                                             |
| **Agent proposals**             | Your agent proposes; you approve or reject in your inbox. Every decision is kept in a permanent history.                                                        |
| **Agent mandate**               | Set which vaults your agents may suggest, how large, how often and until when.                                                                                  |
| **PrigenFi agent**              | Optional. Checks the vaults in your mandate about every 15 minutes and suggests a small deposit when one passes fixed rules. You still approve and sign.        |
| **Pause switch**                | One action cancels all agent access and closes waiting proposals.                                                                                               |
| **Portfolio**                   | Vault positions and pending batches, decrypted only in your browser.                                                                                            |
| **Activity & alerts**           | An activity feed plus in-app and webhook notifications for new proposals, settled batches, a late keeper or a paused vault.                                     |
| **Market research**             | Live public market data across Ethereum, Base, Arbitrum, Optimism, Polygon and BNB Chain, with integrity screening and saved markets.                           |
| **Quantum-safe agent identity** | Require your agent to sign every proposal with its own post-quantum key (ML-DSA-65), so a stolen access key is not enough.                                      |
| **Permission preview**          | See in plain language exactly what an agent permission would allow before anything is granted.                                                                  |

The full flow has run end to end on Sepolia: agent research → proposal → owner approval → encrypted vault deposit → settlement → claim → redeem, signed from the owner's own wallet. The in-app deposit screens are built and browser-tested; their first live Sepolia run is next.

## Privacy: what stays private and what does not

| Private (encrypted)                                 | Public                                                                                         |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Your confidential token balances                    | That your wallet interacted with a confidential token or vault                                 |
| The amount of each confidential transfer or deposit | Shielding from a public token, which reveals the maximum amount you could later move privately |
| The amount you enter when approving a proposal      | Proposal metadata you share with PrigenFi (which vault, rationale, decision)                   |

PrigenFi's servers never store plaintext amounts or decrypted balances. See [privacy and confidentiality](docs/CONFIDENTIAL_VAULTS.md#how-a-confidential-vault-works) and the [post-quantum readiness review](docs/POST_QUANTUM_READINESS.md).

## Built for the post-quantum era

Encrypted data on a public blockchain stays there forever, so it has to withstand the computers of the future.

- **Your encrypted amounts** use Zama's lattice-based encryption, which Zama documents as post-quantum, and reach your browser through ML-KEM.
- **Your agent's identity** can use ML-DSA-65, the NIST post-quantum signature standard.
- **Not yet:** wallet signatures, Ethereum transactions and Zama's on-chain attestations still use classical cryptography, so PrigenFi is not quantum-safe end to end. The app shows exactly what is and is not covered on its privacy page, and your agent can read the same report.

Details: [post-quantum readiness](docs/POST_QUANTUM_READINESS.md).

## Connect your AI agent

PrigenFi speaks the [Model Context Protocol](https://modelcontextprotocol.io) (MCP).

- **Hosted, owner-scoped endpoint:** sign in on `/agents`, create an agent profile, and connect with a revocable access key or OAuth 2.1. Your agent can research, read vault status, and send you proposals.
- **Public research endpoint:** read-only market research with no sign-in, once the operator enables it.
- **Agent skills:** six installable skills at `/skills/index.json`: market diligence, DeFi risk, confidential readiness, confidential vault allocation, proposal writing, and quantum-safe agent identity.

No PrigenFi tool can sign, move funds or decrypt anything. See [agent connection](docs/AGENT_CONNECTION.md) and [hosted MCP](docs/REMOTE_AGENT_MCP.md).

## Safety model

- **Your keys stay yours.** PrigenFi never asks for a private key or seed phrase, and agents never receive one.
- **No contract deployments.** The PrigenFi app never asks you to deploy a contract.
- **Approval is not execution.** Approving a proposal records your agreement; you still sign the transaction yourself.
- **Fail closed.** Unknown vaults, stale research, the wrong chain or an unavailable confidential route all block an action instead of guessing.
- **Nothing invented.** No mock balances, fabricated yields or demo profits. If data is unavailable, PrigenFi says so.
- **Revocable.** Revoke one agent at any time, or pause them all at once. Resuming never restores old access.

## Roadmap

| Stage                                    | Status                                                                                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Confidential vaults, proposals, tracking | Working on Sepolia testnet; public hosting next                                                                                                                                                |
| Agent execution with encrypted budgets   | In development. A smart-account module lets an agent deposit only into vaults you approved, within an **encrypted** spending budget. Requires independent review before any public deployment. |
| PrigenFi-run agent with your mandate     | First version built: rule-based suggestions inside your mandate, with a pause switch. First live Sepolia run and yield data are next.                                                          |
| Confidential swaps                       | Waiting on Zama's confidential RFQ to open to integrators. No public fallback.                                                                                                                 |
| Mainnet                                  | After independent security review, hosted infrastructure and a staged launch.                                                                                                                  |

Details: [product gap map](docs/PRODUCT_GAP_MAP.md) and [next steps](docs/NEXT_STEPS.md).

## Built with

[Zama FHE](https://www.zama.org) and the Zama SDK · confidential tokens (ERC-7984) · Zama confidential ERC-4626 vaults · smart accounts (ERC-4337, ERC-7579, ERC-7913) on [OpenZeppelin](https://openzeppelin.com) · [Model Context Protocol](https://modelcontextprotocol.io) · Next.js · PostgreSQL · Foundry · viem

## For developers

```sh
pnpm install --frozen-lockfile
pnpm contracts:build
pnpm dev
```

| Path                  | What it is                                                |
| --------------------- | --------------------------------------------------------- |
| `apps/web`            | The PrigenFi web app, API and hosted MCP endpoints        |
| `packages/shared`     | Schemas, policy checks, vault catalog and market research |
| `packages/sdk`        | Typed chain reads and simulation                          |
| `packages/zama`       | Zama confidential token verification and SDK facade       |
| `services/mcp-server` | Local MCP server                                          |
| `services/api`        | Public metadata service                                   |
| `contracts`           | Smart-account modules and Foundry tests                   |
| `infra/migrations`    | PostgreSQL migrations                                     |

Full checks: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm test:contracts && pnpm build`. Operator setup: [local operator runbook](docs/LOCAL_OPERATOR_RUNBOOK.md). Architecture and engineering notes: [architecture](docs/ARCHITECTURE.md), [engineering overview](docs/ENGINEERING_OVERVIEW.md), [build status](docs/BUILD_STATUS.md).

## Security

Smart-account contracts are unaudited and testnet-only. Please report vulnerabilities privately through [GitHub security advisories](https://github.com/Oluwa-Laughter/prigenfi/security/advisories/new) rather than opening a public issue.

## Licences

PrigenFi is open source under the [MIT licence](LICENSE). The licence covers the code, not the PrigenFi name or logo. Third-party software keeps its own licences: see [third-party notices](THIRD_PARTY_NOTICES.md). Zama's libraries are free for development and research; commercial use needs a patent licence from Zama.
