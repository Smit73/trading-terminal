# trading-terminal

[![CI](https://github.com/Smit73/trading-terminal/actions/workflows/ci.yml/badge.svg)](https://github.com/Smit73/trading-terminal/actions/workflows/ci.yml)
[![Live Demo](<https://img.shields.io/badge/Live%20Demo-Paper%20Trading%20($10k)-7c3aed>)](https://YOUR-DEPLOYMENT-URL.vercel.app/?demo=1)

A minimalist, non-custodial perpetual futures trading terminal built on the **Hyperliquid API** (**Testnet by default**), featuring a **1-click $10,000 Paper Demo Mode** streamed 1:1 against live Hyperliquid Mainnet liquidity (zero wallet required), ephemeral in-memory **1-Click Session Agent** signing, and non-blocking monetization via **Hyperliquid Builder Codes**.

<!-- Replace with a short screen recording once captured:
![trading-terminal Demo](docs/demo.gif)
-->

---

## Try It in 1 Click (Zero Wallet Needed)

Click **Demo Mode ($10,000 paper)** in the top bar (or open `/?demo=1`) to trade live Hyperliquid Mainnet candles, spreads, and orderbooks with a client-side `$10,000` paper account:

- Executes Market (IoC), Limit (GTC / Post-Only ALO), atomic TP/SL (`normalTpsl`), Cross/Isolated leverage updates, 1-click Close (`reduceOnly`), Cancel, and live mark-to-market PnL / liquidation checks using the exact same `decimal.js` engine.
- Draws live **Entry**, **Liquidation**, **Limit**, **TP**, and **SL** price lines directly on TradingView Lightweight Charts v5 candlesticks.
- Keeps real wallet signing and live order submission completely isolated and disabled while `PAPER DEMO` is active.

---

## Architecture & Data Flow

```mermaid
flowchart LR
    subgraph UI["React Terminal UI (src/components/)"]
        TB["TopBar + MarketSelector"]
        CH["CandlestickChart (v5)"]
        OB["L2 OrderBook"]
        OT["OrderTicket + BuilderBanner"]
        AD["AccountDrawer"]
    end

    subgraph Hooks["Unified Hooks (src/hooks/)"]
        EXEC["useTradingExecution()"]
        ACCT["useActiveAccountView()"]
    end

    subgraph Adapters["Execution Boundary (src/lib/execution/)"]
        LIVE["LiveHyperliquidAdapter (Testnet/Mainnet)"]
        DEMO["DemoTradingAdapter ($10k Paper Engine)"]
    end

    subgraph State["Externalized Zustand Stores (src/stores/)"]
        MS["useMarketStore (WS feeds)"]
        AS["useAccountStore (Live account)"]
        DS["useDemoStore (Isolated paper account)"]
        SS["useSessionStore (Public agent meta)"]
    end

    subgraph Core["Pure Domain Core (src/lib/)"]
        MATH["math/: decimal.js ticks, slippage, normalTpsl"]
        HL["hyperliquid/: Zod schemas, isolated transports, builder"]
        WAL["wallet/: zero-RPC Wagmi EIP-6963 + in-memory agent"]
    end

    HL -->|WS Streams + REST /info| MS
    HL -->|User Streams| AS
    MS -->|External Zustand Subscriber| DS
    MS --> UI
    AS --> ACCT
    DS --> ACCT
    ACCT --> UI
    UI --> EXEC
    EXEC --> LIVE
    EXEC --> DEMO
    LIVE --> MATH
    LIVE --> WAL
    DEMO --> MATH
    DEMO --> DS
```

Key architectural decisions are documented in [docs/adr/001-state-and-ws-architecture.md](docs/adr/001-state-and-ws-architecture.md) and enforced by [AGENTS.md](AGENTS.md).

---

## Security & Financial Correctness Highlights

- **EIP-6963 SVG XSS Defense:** Custom dark Wagmi modal (zero WalletConnect/RainbowKit bloat) renders discovered wallet icons strictly inside native `<img>` tags after passing an allowlisted `data:image/` validator (`src/lib/wallet/eip6963.ts`)—never inline `<svg>`, `<object>`, or `dangerouslySetInnerHTML`.
- **Strict CSP & Zero External EVM RPC Polling:** Production `Content-Security-Policy` (`src/lib/security/headers.ts`) locks `connect-src` exclusively to official Hyperliquid HTTP/WS origins (`object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`), and Wagmi uses a custom guard transport that blocks background Arbitrum RPC calls.
- **Ephemeral In-Memory Session Agent Wallet:** 1-click session keypairs live strictly inside non-exported JS closures (`viem/accounts`)—never persisted to `localStorage`/`sessionStorage`/cookies or logged, assigned a 24h protocol `valid_until` expiry, wiped immediately on reload/disconnect/`onAccountsChanged`, and permanently retired from reuse to prevent Hyperliquid nonce-pruning replay risks. All supported L1 actions attach `expiresAfter` (`+60s`).
- **Delisted Asset-Index Preservation & Core Perp DEX Scoping:** Captures each asset's original `meta.universe` index **before** filtering `isDelisted: true` markets (preventing off-by-one order routing bugs) and scopes strictly to Hyperliquid's core perpetual DEX (`dex: ""`). Switching between Testnet and Mainnet feeds atomically wipes cached indices and hard-disables real execution in View-Only Mainnet mode.
- **Arbitrary-Precision `decimal.js` Math & Execution Protection:** Zero native JS float math for order pricing, sizing, or paper accounting. Enforces Hyperliquid's 5 significant figures, `6 - szDecimals` decimal cap (with integer-price exception and sub-penny chart precision), size round-DOWN, `$10` minimum opening notional (`reduceOnly` exempt), `[0.05%, 5%]` clamped IoC slippage (warning `> 2%`), hardcoded `r: true` + 8% protective bounds on market TP/SL stops, and `normalTpsl` per-order status parsing to alert immediately on unprotected partial fills.
- **Non-Blocking Builder Code Monetization:** Startup Zod validation (`1..100` tenths of bps, `0.1%` perps cap), verified `info.maxBuilderFee` gating before attaching `builder: { b, f }`, case-insensitive self-builder auto-omit, main-wallet-only `approveBuilderFee`, exit/cancel exemptions, and clear error handling for Hyperliquid's 10-approval cap and 100 USDC builder equity rules.

---

## Local Setup

```bash
git clone https://github.com/Smit73/trading-terminal.git
cd trading-terminal
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000` (Testnet default) or `http://localhost:3000/?demo=1` (instant `$10,000` Paper Demo Mode).

---

## Environment Variables

| Variable                             | Default   | Description                                                                                            |
| ------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_HL_NETWORK`             | `testnet` | Target Hyperliquid execution network (`testnet` or `mainnet`). Defaults strictly to `testnet`.         |
| `NEXT_PUBLIC_BUILDER_ADDRESS`        | _(empty)_ | Optional valid EVM address (`0x...`) for Hyperliquid Builder Codes. Leave blank to disable cleanly.    |
| `NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS` | `10`      | Optional integer `1..100` in tenths of a basis point (`10` = 1 bps = `0.01%`, max `100` = `0.1%`).     |
| `NEXT_PUBLIC_DEFAULT_DEMO_MODE`      | `false`   | Set to `true` on portfolio deployments to auto-open Paper Demo Mode (`?demo=0` / `?demo=1` overrides). |

---

## Scripts

| Command                | Purpose                                                                   |
| ---------------------- | ------------------------------------------------------------------------- |
| `npm run dev`          | Start local Next.js development server                                    |
| `npm run build`        | Run optimized Next.js production build                                    |
| `npm run start`        | Serve production build                                                    |
| `npm run typecheck`    | Strict TypeScript check (`strict` + `noUncheckedIndexedAccess`)           |
| `npm run lint`         | ESLint check (`--max-warnings 0`, bans `any` & `dangerouslySetInnerHTML`) |
| `npm run format:check` | Verify Prettier formatting                                                |
| `npm test`             | Run Vitest unit test suites                                               |

---

## Project Layout

```text
trading-terminal/
├── .github/workflows/ci.yml    # GitHub Actions CI (Node 24, typecheck/lint/format/test/build)
├── AGENTS.md                   # Mandatory engineering, precision, builder & security invariants
├── docs/adr/
│   └── 001-state-and-ws-architecture.md
├── next.config.ts              # Strict CSP & HTTP security headers
└── src/
    ├── app/                    # Next.js App Router entrypoints & dark terminal styling
    ├── components/             # TopBar, CandlestickChart, OrderBook, OrderTicket, AccountDrawer, Wallet modals
    ├── hooks/                  # useTradingExecution & useActiveAccountView
    ├── lib/
    │   ├── demo/               # Pure decimal.js $10k paper matching, PnL, TP/SL & liquidation engine
    │   ├── execution/          # TradingExecutionAdapter + Live & Demo adapters
    │   ├── hyperliquid/        # Zod schemas, isolated transports, candles, universe, builder utils
    │   ├── math/               # Hyperliquid tick/size precision, slippage, previews, order-builder
    │   ├── security/           # Strict CSP & HTTP security header builders
    │   └── wallet/             # Zero-RPC Wagmi EIP-6963 config, icon sanitizer, in-memory session agent
    └── stores/                 # Isolated Zustand stores (market, account, demo, session, ticket)
```
