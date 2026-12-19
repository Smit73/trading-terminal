# trading-terminal

[![CI](https://github.com/Smit73/trading-terminal/actions/workflows/ci.yml/badge.svg)](https://github.com/Smit73/trading-terminal/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-7c3aed)](https://trading-terminal-opal-iota.vercel.app/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)

A non-custodial perpetual futures trading terminal engineered for **real-time WebSocket market ingestion**, **arbitrary-precision `decimal.js` financial math**, and **client-side non-custodial execution** on the Hyperliquid API (Testnet by default)—with a 1-click **$10,000 Paper Demo Mode** running live against Mainnet feeds with zero wallet required.

**Live Demo:** [https://trading-terminal-opal-iota.vercel.app/](https://trading-terminal-opal-iota.vercel.app/)

---

## Try It in 1 Click (Zero Wallet Needed)

Open the [Live Demo](https://trading-terminal-opal-iota.vercel.app/) or click **Demo Mode ($10,000 paper)** in the top bar (or append `/?demo=1`) to trade live Hyperliquid Mainnet candles, spreads, and L2 orderbooks with a client-side `$10,000` paper account:

- Supports Market (IoC), Limit (GTC / Post-Only ALO), atomic TP/SL (`normalTpsl`), Cross/Isolated leverage, 1-click Close (`reduceOnly`), Cancel, and live mark-to-market PnL & liquidation simulation.
- Renders live **Entry**, **Liquidation**, **Limit**, **TP**, and **SL** price lines directly on TradingView Lightweight Charts v5 candlesticks.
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

Key architectural decisions are documented in [docs/adr/001-state-and-ws-architecture.md](docs/adr/001-state-and-ws-architecture.md).

---

## Security & Financial Correctness Highlights

- **EIP-6963 SVG XSS Defense:** Custom dark Wagmi modal validates wallet icons against an allowlisted `data:image/` regex and renders them exclusively in `<img>` tags—never inline `<svg>`, `<object>`, or `dangerouslySetInnerHTML`.
- **Strict CSP & Zero External RPC Polling:** Production CSP locks `connect-src` strictly to official Hyperliquid HTTP/WS origins (`object-src 'none'`, `frame-ancestors 'none'`), and Wagmi blocks background Arbitrum RPC calls.
- **Ephemeral In-Memory Session Agent:** 1-click session keypairs live solely in JS closures with 24h `valid_until` expiry and `+60s` `expiresAfter` deadlines, wipe on reload/disconnect/account switch, and retire addresses permanently against replay.
- **Delisted Asset-Index Preservation:** Captures original `meta.universe` indices before filtering `isDelisted` assets, scopes strictly to the core perp DEX, and atomically resets cached indices when switching between Testnet and Mainnet feeds.
- **Arbitrary-Precision `decimal.js` Engine:** Enforces 5 significant figures, `6 - szDecimals` tick caps (including sub-penny chart precision), size round-DOWN, `$10` min notional, clamped IoC slippage, hardcoded `r: true` TP/SL bounds, and `normalTpsl` partial-fill alerts.
- **Protocol Builder Code Integration:** Validates config at startup (`1..100` tenths bps), gates `builder: { b, f }` on verified `info.maxBuilderFee`, auto-omits self-builders, never blocks exits/cancels, and classifies protocol cap/equity errors.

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
├── docs/adr/
│   └── 001-state-and-ws-architecture.md
├── LICENSE                     # MIT License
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

---

## License

Released under the [MIT License](LICENSE).
