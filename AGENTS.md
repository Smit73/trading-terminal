# perps-ui — Engineering Standards & Safety Invariants

This file is **mandatory** for all development inside `./perps-ui/`.

## 1. Workspace Boundary & Git Hygiene

- Scope all file edits, `npm` commands, tests, and `git` operations strictly inside `./perps-ui/`. Never modify files in the parent `aiOS/` directory.
- Keep `.gitignore` strict: ignore `.env` and all `.env.*` files except `.env.example`.
- Use **Conventional Commits** (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`).
- Every task must pass `npm run typecheck`, `npm run lint` (zero warnings), and `npm test` before completion.

## 2. Network Default (Testnet First)

- **Testnet Default:** Default ALL HTTP endpoints, WebSocket endpoints, Wagmi chain targets, and automated tests to **Hyperliquid Testnet** (`https://api.hyperliquid-testnet.xyz`, `wss://api.hyperliquid-testnet.xyz/ws`).
- Switch execution to Mainnet (`https://api.hyperliquid.xyz`, `wss://api.hyperliquid.xyz/ws`) **only** when `NEXT_PUBLIC_HL_NETWORK=mainnet` is explicitly configured.
- **Read-Only Mainnet Market Data Mode:** Testnet builds may offer an explicit **Mainnet Data (View Only)** toggle for live Mainnet market/chart viewing. In View-Only mode, all order submission, cancel, close, and leverage actions MUST be hard-disabled at both the UI and execution-adapter boundaries, and market universe state MUST reset atomically on switch so Testnet and Mainnet asset indices can never mix.
- Validate all environment variables at startup via Zod (`src/lib/hyperliquid/config.ts`).

## 3. Non-Custodial Signing & Ephemeral Session Agent Wallet

- **Never persist or expose private keys:** NEVER store, persist (`localStorage`, `sessionStorage`, `cookies`, IndexedDB), log, serialize (including Zustand DevTools or React component state), or transmit raw private keys.
- All user-authorized signatures occur strictly client-side via connected EVM wallets (`viem`/`wagmi`).
- **1-Click Session Agent Wallet invariants:**
  1. Generate a brand-new ephemeral agent keypair strictly in JS memory per session (`viem/accounts`), kept isolated inside a non-exported module ref/closure.
  2. Wipe the in-memory agent wallet immediately on page reload, wallet disconnect, or account change (`onAccountsChanged`).
  3. **Never reuse deregistered or prior agent addresses** (prevents Hyperliquid nonce-pruning replay risks).
  4. Append a 24h `valid_until <epochMs>` suffix to `approveAgent` `agentName` for protocol-level expiry.
  5. Attach an `expiresAfter` deadline (`defaultExpiresAfter: () => Date.now() + 60_000`) to signed L1 actions via `ExchangeClient` where supported.
  6. Require the user's **main wallet** (never an agent wallet) for `approveAgent` and `approveBuilderFee`, and display the exact target address, expiry, and fee rate clearly in the UI before prompting the signature.

## 4. Decimal Precision & Execution Safety

- **Zero native JS floating-point math:** NEVER use native JS `number` arithmetic (`+`, `-`, `*`, `/`, `toFixed`) for order size, limit price, tick rounding, slippage bounds, notional checks, or liquidation/fee calculations. Route all financial math through `src/lib/math/` backed by `decimal.js`.
- **Hyperliquid Perps Price Tick Rules:**
  - Maximum **5 significant figures** AND maximum **`6 - szDecimals` decimal places**.
  - **Integer exception:** Whole integer prices are always permitted regardless of significant figure count (e.g., `123456` is valid; `12345.6` is invalid).
  - Always strip trailing fractional zeros and trailing decimal points before signing EIP-712 payloads.
- **Size Rounding & Notional Floor:**
  - Always round order sizes **DOWN** (`ROUND_DOWN`) to the asset's `szDecimals`—never up.
  - Enforce Hyperliquid's **$10 USD** minimum order notional on opening orders; allow `reduceOnly` orders and 1-click Position Close actions to exit positions of any notional size.
- **Slippage & Order Protection:**
  - Hard-clamp editable Market (IoC) slippage between **0.05%** and **5%** (default **0.5%**), with an explicit UI warning banner above **2%**.
  - Hardcode `reduceOnly: true` (`r: true`) on all TP/SL orders and 1-click Position Close actions.
  - For market TP/SL triggers (`isMarket: true`), set worst-acceptable limit price `p` past `triggerPx` (8% protective bound, tick-rounded in execution direction) so stops execute across price gaps rather than resting unfilled.
  - Validate TP/SL trigger price direction against order side and reference/mark price before signing.
  - Parse per-order statuses returned from `normalTpsl` IOC entries and alert the user immediately if a partial or full entry fill leaves the position without active TP/SL protection.

## 5. Market Universe & Chart Invariants

- **Core Perp DEX Only:** Scope v1 strictly to the default Hyperliquid core perpetuals DEX (`dex` omitted / default) so third-party HIP-3 markets are never mixed in unintentionally.
- **Preserve Asset Indices:** Map and preserve each asset's original `meta.universe` array index **before** filtering out `isDelisted: true` (or halted) markets for search/display. Never index into a filtered array to derive asset ID `a`.
- **Dynamic Per-Coin Constraints:** On market switch, enforce each coin's `onlyIsolated` flag (locking the ticket to Isolated when `true`) and clamp leverage to `maxLeverage`.
- **Deterministic Chart & Stream Cleanup:**
  - Source chart price lines strictly from `clearinghouseState` (`entryPx`, non-null `liquidationPx`) and `frontendOpenOrders` (including trigger/TP/SL orders).
  - On market switch, timeframe change, or wallet disconnect/account change: explicitly clear all chart price lines via `removePriceLine`, unsubscribe stale WebSocket streams, and guard async `candleSnapshot` fetches with request-ID + `AbortController` checks so stale data can never bleed across coins.

## 6. Builder Code Safety

- **Startup Validation:** Validate `NEXT_PUBLIC_BUILDER_ADDRESS` (valid EVM address via `viem` `isAddress`) and `NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS` (integer `1..100`, respecting Hyperliquid's `0.1%` perps cap) at startup. If unset or invalid, disable builder logic cleanly without blocking trading.
- **Verified Attachment:** Query `info.maxBuilderFee` (tenths of a basis point). Attach `builder: { b, f }` **only** when `maxBuilderFee >= configuredFeeTenthsBps`.
- **Exact Percent Conversion:** Convert tenths of a basis point to an exact percent string (e.g., `1` -> `"0.001%"`, `10` -> `"0.01%"`, `100` -> `"0.1%"`) for main-wallet `approveBuilderFee`, displaying both builder address and fee rate explicitly in the approval banner.
- **Non-Blocking UX & Self-Builder Exclusion:**
  - Never auto-chain `approveBuilderFee` inside order submission (avoid training blind signing). If unapproved, show the non-blocking 1-click banner and omit `builder` from submitted orders.
  - Auto-omit `builder` and hide the banner whenever the connected wallet matches `NEXT_PUBLIC_BUILDER_ADDRESS` (case-insensitive).
  - Ensure `reduceOnly`, TP/SL, Position Close, and Cancel actions can **never** be blocked by builder approval state.
  - Surface clear, actionable UI errors for Hyperliquid's 10-approval wallet cap and builder-account requirements (e.g., 100 USDC builder perps equity / standard account mode).

## 7. Security

- **Strict Content Security Policy & HTTP Headers (`next.config.ts`):**
  - Lock production `connect-src` strictly to `'self'` and official Hyperliquid HTTP/WebSocket origins (`api.hyperliquid-testnet.xyz` and `api.hyperliquid.xyz` for Read-Only Mainnet Market Data viewing on Testnet builds; `api.hyperliquid.xyz` only on Mainnet builds). Dev mode (`NODE_ENV !== 'production'`) relaxes only `localhost` HMR (`http://localhost:*`, `ws://localhost:*`) and `'unsafe-eval'` for Next.js Fast Refresh.
  - Enforce `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and restrictive `Permissions-Policy`.
- **Zero External RPC Polling in Wagmi:** Wagmi MUST NOT send background HTTP requests to external Arbitrum / Arbitrum Sepolia public RPCs (which violate our strict CSP). All account reads flow through Hyperliquid's `/info` API, and EIP-712 signing uses solely the injected wallet provider (`eth_signTypedData_v4`).
- **DOM & Asset Safety:**
  - Zero `dangerouslySetInnerHTML`, zero `eval`, and zero dynamic inline `<svg>` or `<object>` for third-party data.
  - Render EIP-6963 wallet icons strictly inside `<img>` elements after validating the icon URI matches an allowlisted `data:image/` prefix (`png`, `jpeg`, `jpg`, `webp`, `gif`, `svg+xml`) to prevent SVG XSS.
- **Runtime Boundary Validation:** Validate all external API payloads, WebSocket frames, env variables, and user inputs with **Zod** (`unknown` -> typed schema).
- **Minimal Vetted Dependencies:** Keep runtime dependencies minimal and audited. Do not add WalletConnect, RainbowKit, or third-party icon packages in v1 (use pure static JSX SVG components).

## 8. Strict Typing, Separation of Concerns & Execution Adapter

- Enforce TypeScript `strict: true` and `noUncheckedIndexedAccess: true`. Ban `any` (`@typescript-eslint/no-explicit-any: "error"`).
- Decouple architecture layers strictly:
  - `src/lib/math/` — pure financial math & order payload builders (no React, no network I/O)
  - `src/lib/hyperliquid/` — env config, Zod schemas, transports, clients, universe, builder utils
  - `src/lib/wallet/` — Wagmi config (no external RPCs), EIP-6963 icon sanitizer, in-memory session agent
  - `src/lib/execution/` — `TradingExecutionAdapter` interface & live Hyperliquid implementation (enables future client-side Portfolio Demo Mode without refactoring UI components)
  - `src/stores/` — Zustand stores holding high-frequency WebSocket state outside React render loops
  - `src/components/` — pure presentational & interactive React UI wired through hooks and selective Zustand selectors

## 9. Documentation (TSDoc & ADRs)

- Add concise **TSDoc** comments to all exported functions, hooks, classes, and non-trivial types explaining **why** the logic exists, exact units, edge cases, and failure modes—never write redundant comments that merely restate TypeScript syntax.
- Maintain `README.md` and lightweight Architecture Decision Records in `docs/adr/`.
