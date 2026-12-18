# ADR 001: State Management, WebSocket Lifecycle, CSP & Execution Adapter Architecture

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

A perpetual futures terminal ingests high-frequency market streams (`l2Book`, `candle`, `activeAssetCtx`, `webData2`/`userFills`) while maintaining zero-jank charting, deterministic cleanup on coin or account switches, strict Content Security Policy (CSP) isolation, and low-latency non-custodial signing. Standard React Context or unfiltered component state triggers excessive re-renders and risks race conditions across coins and wallets.

## Decisions

### 1. Externalized High-Frequency State in Zustand

- Live market data (`meta.universe` indexed by raw protocol asset ID, `assetCtxs`, `l2Book`) and account streams (`clearinghouseState`, `frontendOpenOrders`, `userFills`, `maxBuilderFee`) live in focused **Zustand** stores (`src/stores/`) updated directly from a dedicated WebSocket lifecycle manager (`src/lib/hyperliquid/ws-manager.ts`).
- React components subscribe via narrow primitive/slice selectors so L2 book ticks never re-render the order ticket, top bar, or account drawer.

### 2. Imperative Chart Lifecycle & Race-Condition Guards

- TradingView `lightweight-charts` v5 operates imperatively inside a dedicated canvas ref, decoupled from React state re-renders for tick-by-tick `series.update(...)` calls.
- Historical `candleSnapshot` fetches are guarded by both a monotonically incrementing **request ID** and an `AbortController`. On coin switch, timeframe change, or wallet disconnect/account switch:
  1. Abort any in-flight `candleSnapshot` request.
  2. Unsubscribe stale `candle` / `l2Book` / `activeAssetCtx` WS channels before opening replacements.
  3. Explicitly remove all tracked `IPriceLine` references via `series.removePriceLine(...)` before rendering lines from the new coin/account.

### 3. Dual-Signer Non-Custodial Model & Zero-RPC Wagmi

- **Main Wallet (Wagmi EIP-6963):** Used exclusively for wallet discovery/connection and high-privilege user-signed actions (`approveAgent`, `approveBuilderFee`, or direct fallback signing). To uphold our strict `connect-src` CSP (which allows only Hyperliquid origins), Wagmi is configured without external Arbitrum/Arbitrum Sepolia HTTP RPC polling—all account data comes from Hyperliquid `/info`, and EIP-712 signing routes strictly through the injected wallet's `eth_signTypedData_v4`.
- **Ephemeral Session Agent Wallet:** Generated in JS memory per session (`viem/accounts`) inside a non-exported module ref (never persisted, never logged, never stored in Zustand). Approved for 24h via `approveAgent` (`valid_until <ms>`), attached to an `ExchangeClient` with `defaultExpiresAfter: () => Date.now() + 60_000`, and wiped immediately on reload, disconnect, or `onAccountsChanged` without ever reusing old addresses.

### 4. Execution Adapter Boundary (`TradingExecutionAdapter`)

- All trading mutations (`placeOrder`, `cancelOrder`, `closePosition`, `updateLeverage`, `approveSessionAgent`, `approveBuilderFee`) sit behind a typed `TradingExecutionAdapter` interface exposed via `useTradingExecution`.
- **Consequence:** React UI components remain completely agnostic to whether actions execute against Hyperliquid Testnet/Mainnet or a future client-side Portfolio Demo Mode simulator, enabling Phase 5 demo mode without touching UI components.

## Consequences

- **Positive:** Predictable 60fps UI under volatile L2 bursts, zero cross-coin chart bleed, strict CSP compliance with zero external RPC leaks, and clean extensibility for demo/paper trading.
- **Trade-offs:** Slightly more explicit lifecycle wiring in `ws-manager.ts` and `CandlestickChart.tsx`, mitigated by focused unit tests and clear TSDoc invariants.
