import type { CandleInterval } from "./schemas";

/** Hard maximum number of candlesticks Hyperliquid returns per `candleSnapshot` call. */
export const HYPERLIQUID_MAX_CANDLES_PER_SNAPSHOT = 5_000;

/** Default initial visible bars on chart load so candles appear crisp and zoomed-in. */
export const INITIAL_VISIBLE_BAR_COUNT = 120;

/** Milliseconds per candlestick bar for each supported v1 interval. */
export const CANDLE_INTERVAL_MS: Record<CandleInterval, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000,
};

/**
 * Interval-scaled history bar targets bounded strictly by Hyperliquid's 5,000-candle cap.
 * Gives traders deep scrollback per timeframe without requesting unnecessary centuries on `1d`.
 */
export const INTERVAL_HISTORY_BARS: Record<CandleInterval, number> = {
  "1m": 1_500, // ~25 hours
  "5m": 1_500, // ~5.2 days
  "15m": 1_500, // ~15.6 days
  "1h": 1_500, // ~62.5 days
  "4h": 1_200, // ~200 days
  "1d": 730, // ~2 years
};

/** Snapshot fetch window returned by {@link getCandleSnapshotWindow}. */
export interface CandleSnapshotWindow {
  startTime: number;
  endTime: number;
  targetBars: number;
}

/** Visible logical range passed to `chart.timeScale().setVisibleLogicalRange`. */
export interface ChartLogicalRange {
  from: number;
  to: number;
}

/**
 * Computes an interval-scaled `candleSnapshot` time window strictly capped at Hyperliquid's
 * 5,000-candle maximum.
 */
export function getCandleSnapshotWindow(
  interval: CandleInterval,
  nowMs: number = Date.now(),
): CandleSnapshotWindow {
  const targetBars = Math.min(
    HYPERLIQUID_MAX_CANDLES_PER_SNAPSHOT,
    INTERVAL_HISTORY_BARS[interval],
  );
  const lookbackMs = CANDLE_INTERVAL_MS[interval] * targetBars;
  return {
    startTime: Math.max(0, nowMs - lookbackMs),
    endTime: nowMs,
    targetBars,
  };
}

/**
 * Computes a crisp initial visible logical range (roughly the most recent ~120 bars plus a
 * small right-side margin) so historical scrollback does not squeeze candles into thin slivers
 * or leave wide empty gaps on sparse low-liquidity tickers.
 */
export function computeInitialVisibleLogicalRange(
  barCount: number,
  targetVisibleBars: number = INITIAL_VISIBLE_BAR_COUNT,
): ChartLogicalRange | null {
  if (barCount <= 0) {
    return null;
  }
  const rightPadding = Math.min(5, Math.max(2, Math.round(barCount * 0.04)));
  if (barCount <= targetVisibleBars) {
    return {
      from: -1,
      to: barCount - 1 + rightPadding,
    };
  }
  return {
    from: barCount - targetVisibleBars,
    to: barCount - 1 + rightPadding,
  };
}
