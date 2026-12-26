# perps-ui — Project Rules (Lean)

Mandatory rules for all work inside `./perps-ui/` (`Smit73/trading-terminal`).

## 1. Workspace Boundary & Verification Gates

- Scope all file edits, `npm` commands, tests, and `git` operations strictly inside `./perps-ui/`. Never modify files in parent `C:\aiOS\`.
- Keep `.gitignore` strict: ignore `.env` and all `.env.*` files except `.env.example`.
- Use **Conventional Commits** (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`).
- Every change must pass `npm run format:check`, `npm run typecheck`, `npm run lint` (`--max-warnings 0`), `npm test`, and `npm run build` before completion.

## 2. Non-Negotiable Safety Invariants

- **Testnet Default:** Default all endpoints, WS streams, and tests to Hyperliquid Testnet unless `NEXT_PUBLIC_HL_NETWORK=mainnet`. Read-Only Mainnet Data and Paper Demo modes MUST hard-disable real signing/orders and atomically reset cached universe state on switch.
- **Non-Custodial & Ephemeral Keys:** Never persist (`localStorage`/`sessionStorage`/cookies/IndexedDB), log, or serialize raw private keys. Session agent keys live strictly in a JS closure, wipe on reload/disconnect/`onAccountsChanged`, and never reuse prior addresses.
- **Exact Financial Math:** Zero native JS float math (`+`, `-`, `*`, `/`, `toFixed`) for prices, sizes, ticks, slippage, or PnL — route all financial math through `src/lib/math/` (`decimal.js`).
- **Security & Strict Types:** Strict CSP (`src/lib/security/headers.ts`), zero external Wagmi RPC polling, zero `dangerouslySetInnerHTML`/`eval`/dynamic third-party `<svg>`, Zod validation on all external inputs, TypeScript `strict: true` + `noUncheckedIndexedAccess: true`, and zero `any`.

## 3. Architecture Map

- `src/lib/math/` — pure `decimal.js` precision, slippage, previews, order payload builders (no React/I/O)
- `src/lib/hyperliquid/` — Zod schemas, isolated Testnet/Mainnet transports, candles, universe, builder utils
- `src/lib/wallet/` — zero-RPC Wagmi EIP-6963 config, `data:image/` icon sanitizer, in-memory session agent
- `src/lib/execution/` & `src/lib/demo/` — `TradingExecutionAdapter`, live Hyperliquid adapter, `$10k` paper engine
- `src/stores/` — isolated Zustand stores (`market`, `account`, `demo`, `session`, `ticket`) outside React render loops
- `src/components/` & `src/hooks/` — dark terminal UI wired via `useTradingExecution()` and `useActiveAccountView()`
- Maintain concise **TSDoc** comments on exported functions/hooks/types (explain _why_, units, edge cases) and update `docs/adr/` for major architectural changes.

## 4. Detailed Protocol & Security Skill (Load On Demand)

Before modifying Hyperliquid math/ticks, session agents, builder codes, market universe, chart overlays, or CSP headers, load [hyperliquid-invariants](.agents/skills/hyperliquid-invariants/SKILL.md) for the full specification.
