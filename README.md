# perps-ui

A minimalist, non-custodial perpetual futures trading terminal built on the **Hyperliquid API** (**Testnet by default**), engineered for low-latency personal execution via an ephemeral in-memory Session Agent Wallet and non-blocking monetization via **Hyperliquid Builder Codes**.

## Key Features

- **Testnet-First Architecture:** Defaults to Hyperliquid Testnet (`api.hyperliquid-testnet.xyz`) unless `NEXT_PUBLIC_HL_NETWORK=mainnet` is explicitly set. Includes an optional **Mainnet Data (View Only)** toggle for inspecting live Mainnet market/chart liquidity with order submission hard-disabled so Testnet and Mainnet asset indices can never mix.
- **1-Click Non-Custodial Speed:** Generates an ephemeral session agent keypair strictly in JS memory (wiped on reload, disconnect, or account change; never persisted or logged) while keeping `approveAgent` and `approveBuilderFee` on the user's main wallet.
- **Arbitrary-Precision Financial Math:** Powered by `decimal.js`—enforces Hyperliquid's 5 significant-figure price rules, `6 - szDecimals` decimal caps, integer-price exception, size round-DOWN, `$10` minimum opening notional, and protective TP/SL bounds.
- **Hardened Frontend Security:** Strict Next.js Content Security Policy locked to Hyperliquid endpoints, zero external EVM RPC polling in Wagmi, custom EIP-6963 dark wallet modal with `<img>`-only `data:image/` icon validation, and Zod runtime validation across all API/WS boundaries.
- **Non-Blocking Builder Codes:** Verifies `info.maxBuilderFee` before attaching `builder: { b, f }`, auto-omits self-builder wallets, never blocks exits/cancels, and surfaces actionable errors for protocol caps.

## Local Setup

> Run all commands inside `./perps-ui/`.

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

## Environment Variables

| Variable                             | Default   | Description                                                                                                               |
| ------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_HL_NETWORK`             | `testnet` | Target Hyperliquid network (`testnet` or `mainnet`). Defaults to `testnet` whenever unset.                                |
| `NEXT_PUBLIC_BUILDER_ADDRESS`        | _(empty)_ | Optional valid EVM address (`0x...`) for Hyperliquid Builder Codes. Leave empty to disable builder fees cleanly.          |
| `NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS` | `10`      | Optional integer `1..100` representing fee in tenths of a basis point (`10` = 1 bps = `0.01%`; `100` = `0.1%` perps cap). |

## Scripts

| Command                | Purpose                                                |
| ---------------------- | ------------------------------------------------------ |
| `npm run dev`          | Start local Next.js development server                 |
| `npm run build`        | Build production bundle                                |
| `npm run start`        | Run production server                                  |
| `npm run typecheck`    | Run strict TypeScript check (`tsc --noEmit`)           |
| `npm run lint`         | Run ESLint with zero-warning gate (`--max-warnings 0`) |
| `npm run format:check` | Verify Prettier formatting                             |
| `npm test`             | Run Vitest unit test suite                             |

## Folder Architecture

```text
perps-ui/
├── AGENTS.md                   # Mandatory engineering, precision, builder & security invariants
├── docs/
│   └── adr/
│       └── 001-state-and-ws-architecture.md
├── next.config.ts              # Strict CSP & HTTP security headers
└── src/
    ├── app/                    # Next.js App Router entrypoints & dark terminal styling
    ├── components/             # Decoupled Liquid-inspired UI (topbar, chart, orderbook, ticket, account, wallet)
    ├── lib/
    │   ├── math/               # Pure decimal.js tick/size rounding, slippage, previews, order builders
    │   ├── hyperliquid/        # Zod env/API schemas, transports, clients, core universe, builder utils
    │   ├── wallet/             # Zero-RPC Wagmi EIP-6963 config, icon sanitizer, in-memory session agent
    │   └── execution/          # TradingExecutionAdapter interface & live Hyperliquid adapter
    └── stores/                 # Zustand stores for high-frequency WS market & account state
```
