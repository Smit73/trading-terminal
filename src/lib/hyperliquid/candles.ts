import type { CandlestickData, UTCTimestamp } from "lightweight-charts";
import { parsePositiveDecimal } from "@/lib/math/precision";
import type { CandleInterval, ValidatedCandle } from "./schemas";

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

/** Normalized historical candle payload ready for Lightweight Charts `series.setData()`. */
export interface NormalizedSnapshotResult {
  /** Strictly ascending, timestamp-deduplicated candles in true UTC seconds. */
  bars: CandlestickData<UTCTimestamp>[];
  /** Timestamp (UTC seconds) of the final bar in {@link bars}, or `null` when empty. */
  lastTime: UTCTimestamp | null;
  /** Exact decimal string close of the chronologically final bar, or `null` when empty. */
  latestClose: string | null;
}

/** Ordered live candle replay output produced by {@link mergeBufferedLiveCandles}. */
export interface BufferedCandleFlushResult {
  /** Monotonic live bars (`time >= lastCommittedTime`) ready for `series.update()`. */
  updates: CandlestickData<UTCTimestamp>[];
  /** Updated high-water mark timestamp after applying {@link updates}. */
  nextLastTime: UTCTimestamp | null;
  /** Exact decimal string close of the newest applied live bar, or `null` when none applied. */
  latestClose: string | null;
}

/**
 * Converts a validated Hyperliquid OHLC candle into a Lightweight Charts bar while keeping
 * raw timestamps in true UTC seconds (`Math.floor(t / 1000)`) — never shifted for local timezones.
 *
 * Price strings are validated through `decimal.js` (`parsePositiveDecimal`) before converting to
 * `number` strictly at the canvas plotting boundary. Returns `null` for malformed or non-positive bars.
 */
export function toChartCandle(candle: ValidatedCandle): CandlestickData<UTCTimestamp> | null {
  if (!Number.isFinite(candle.t) || candle.t < 0) {
    return null;
  }
  const o = parsePositiveDecimal(candle.o);
  const h = parsePositiveDecimal(candle.h);
  const l = parsePositiveDecimal(candle.l);
  const c = parsePositiveDecimal(candle.c);
  if (o === null || h === null || l === null || c === null) {
    return null;
  }
  return {
    time: Math.floor(candle.t / 1000) as UTCTimestamp,
    open: o.toNumber(),
    high: h.toNumber(),
    low: l.toNumber(),
    close: c.toNumber(),
  };
}

/**
 * Normalizes a raw `candleSnapshot` array for Lightweight Charts `series.setData()`:
 * filters invalid/non-positive rows, deduplicates identical UTC-second timestamps (keeping the
 * latest occurrence so `setData` never throws an ascending-time assertion error), and sorts
 * strictly ascending by `time`.
 */
export function normalizeSnapshotCandles(
  rawCandles: ReadonlyArray<ValidatedCandle>,
): NormalizedSnapshotResult {
  const byTime = new Map<number, { bar: CandlestickData<UTCTimestamp>; closeStr: string }>();

  for (const item of rawCandles) {
    const bar = toChartCandle(item);
    if (bar !== null) {
      byTime.set(Number(bar.time), { bar, closeStr: item.c });
    }
  }

  if (byTime.size === 0) {
    return { bars: [], lastTime: null, latestClose: null };
  }

  const ordered = Array.from(byTime.entries()).sort((a, b) => a[0] - b[0]);
  const bars = ordered.map(([, entry]) => entry.bar);
  const lastEntry = ordered[ordered.length - 1];

  return {
    bars,
    lastTime: lastEntry ? lastEntry[1].bar.time : null,
    latestClose: lastEntry ? lastEntry[1].closeStr : null,
  };
}

/**
 * Guards `series.update()` against out-of-order WebSocket candle ticks.
 *
 * Lightweight Charts throws `"Cannot update oldest data"` if `barTime < lastCommittedTime`.
 * Equal timestamps (`barTime === lastCommittedTime`, updating the forming bar) and newer bars
 * (`barTime > lastCommittedTime`) are allowed; older ticks are rejected cleanly.
 */
export function canApplyLiveCandleUpdate(
  barTime: UTCTimestamp,
  lastCommittedTime: UTCTimestamp | null,
): boolean {
  if (lastCommittedTime === null) {
    return true;
  }
  return Number(barTime) >= Number(lastCommittedTime);
}

/**
 * Deduplicates, orders, and filters WebSocket candle ticks buffered while `candleSnapshot` was
 * in-flight so only monotonic updates (`time >= lastCommittedTime`) are replayed after `setData`.
 */
export function mergeBufferedLiveCandles(
  buffered: ReadonlyArray<ValidatedCandle>,
  lastCommittedTime: UTCTimestamp | null,
): BufferedCandleFlushResult {
  const normalized = normalizeSnapshotCandles(buffered);
  if (normalized.bars.length === 0) {
    return {
      updates: [],
      nextLastTime: lastCommittedTime,
      latestClose: null,
    };
  }

  const updates: CandlestickData<UTCTimestamp>[] = [];
  let highWater = lastCommittedTime;
  let latestClose: string | null = null;

  // Rebuild close map from original buffered candles so latestClose retains exact decimal precision.
  const closeByTime = new Map<number, string>();
  for (const item of buffered) {
    const bar = toChartCandle(item);
    if (bar !== null) {
      closeByTime.set(Number(bar.time), item.c);
    }
  }

  for (const bar of normalized.bars) {
    if (!canApplyLiveCandleUpdate(bar.time, highWater)) {
      continue;
    }
    updates.push(bar);
    highWater = bar.time;
    latestClose = closeByTime.get(Number(bar.time)) ?? latestClose;
  }

  return {
    updates,
    nextLastTime: highWater,
    latestClose,
  };
}
