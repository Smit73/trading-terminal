import type { UTCTimestamp } from "lightweight-charts";
import { describe, expect, it } from "vitest";
import {
  CANDLE_INTERVAL_MS,
  HYPERLIQUID_MAX_CANDLES_PER_SNAPSHOT,
  canApplyLiveCandleUpdate,
  computeInitialVisibleLogicalRange,
  getCandleSnapshotWindow,
  mergeBufferedLiveCandles,
  normalizeSnapshotCandles,
  toChartCandle,
} from "../candles";
import { CANDLE_INTERVALS, type ValidatedCandle } from "../schemas";

function makeCandle(overrides: Partial<ValidatedCandle> = {}): ValidatedCandle {
  return {
    t: 1_735_689_600_000, // 2025-01-01T00:00:00Z
    T: 1_735_690_499_999,
    s: "BTC",
    i: "15m",
    o: "94000.5",
    h: "94250.0",
    l: "93900.0",
    c: "94123.4",
    v: "12.5",
    n: 42,
    ...overrides,
  };
}

describe("interval-scaled candle snapshot window & initial visible zoom", () => {
  it("scales startTime per interval strictly within Hyperliquid's 5,000-candle cap", () => {
    const now = 1_800_000_000_000;
    for (const interval of CANDLE_INTERVALS) {
      const win = getCandleSnapshotWindow(interval, now);
      expect(win.targetBars).toBeGreaterThan(0);
      expect(win.targetBars).toBeLessThanOrEqual(HYPERLIQUID_MAX_CANDLES_PER_SNAPSHOT);
      expect(win.endTime).toBe(now);
      expect(win.endTime - win.startTime).toBe(CANDLE_INTERVAL_MS[interval] * win.targetBars);
    }

    // 1d lookback span is strictly much wider than 1m lookback span
    const win1m = getCandleSnapshotWindow("1m", now);
    const win1d = getCandleSnapshotWindow("1d", now);
    expect(win1d.endTime - win1d.startTime).toBeGreaterThan(
      (win1m.endTime - win1m.startTime) * 300,
    );
  });

  it("frames the latest ~120 bars for deep history and fits sparse tickers cleanly", () => {
    expect(computeInitialVisibleLogicalRange(0)).toBeNull();

    const deep = computeInitialVisibleLogicalRange(1500, 120);
    expect(deep).toEqual({ from: 1380, to: 1504 });

    const sparse = computeInitialVisibleLogicalRange(18, 120);
    expect(sparse).toEqual({ from: -1, to: 19 });
  });
});

describe("candle snapshot normalization & live-tick ordering guards", () => {
  it("keeps raw timestamps in true UTC seconds and rejects malformed prices", () => {
    const bar = toChartCandle(makeCandle({ t: 1_735_689_600_999, c: "0.003412" }));
    expect(bar).toEqual({
      time: 1_735_689_600,
      open: 94000.5,
      high: 94250,
      low: 93900,
      close: 0.003412,
    });

    expect(toChartCandle(makeCandle({ o: "0" }))).toBeNull();
    expect(toChartCandle(makeCandle({ c: "-1.5" }))).toBeNull();
    expect(toChartCandle(makeCandle({ h: "NaN" }))).toBeNull();
    expect(toChartCandle(makeCandle({ t: -1000 }))).toBeNull();
  });

  it("sorts unsorted snapshots ascending, deduplicates equal timestamps keeping latest, and extracts exact latestClose", () => {
    const raw: ValidatedCandle[] = [
      makeCandle({ t: 1_735_691_400_000, c: "0.003510" }), // t2 (latest chronologically)
      makeCandle({ t: 1_735_689_600_000, c: "0.003100" }), // t0 (older duplicate)
      makeCandle({ t: 1_735_690_500_000, o: "0", c: "0.003200" }), // invalid price -> filtered
      makeCandle({ t: 1_735_689_600_500, c: "0.003155" }), // t0 (same UTC second -> replaces older)
      makeCandle({ t: 1_735_690_500_000, c: "0.003340" }), // t1
    ];

    const normalized = normalizeSnapshotCandles(raw);

    expect(normalized.bars.map((b) => b.time)).toEqual([
      1_735_689_600, 1_735_690_500, 1_735_691_400,
    ]);
    expect(normalized.bars[0]?.close).toBe(0.003155);
    expect(normalized.lastTime).toBe(1_735_691_400);
    expect(normalized.latestClose).toBe("0.003510");

    expect(normalizeSnapshotCandles([])).toEqual({
      bars: [],
      lastTime: null,
      latestClose: null,
    });
  });

  it("blocks out-of-order live ticks older than lastCommittedTime while allowing equal and newer ticks", () => {
    const lastTime = 1_735_690_500 as UTCTimestamp;

    expect(canApplyLiveCandleUpdate(1_735_689_600 as UTCTimestamp, lastTime)).toBe(false);
    expect(canApplyLiveCandleUpdate(1_735_690_499 as UTCTimestamp, lastTime)).toBe(false);
    expect(canApplyLiveCandleUpdate(1_735_690_500 as UTCTimestamp, lastTime)).toBe(true);
    expect(canApplyLiveCandleUpdate(1_735_691_400 as UTCTimestamp, lastTime)).toBe(true);
    expect(canApplyLiveCandleUpdate(1_735_689_600 as UTCTimestamp, null)).toBe(true);
  });

  it("flushes buffered in-flight live ticks strictly monotonically after snapshot commit", () => {
    const snapshotLastTime = 1_735_690_500 as UTCTimestamp;
    const buffered: ValidatedCandle[] = [
      makeCandle({ t: 1_735_689_600_000, c: "94010.0" }), // stale -> dropped
      makeCandle({ t: 1_735_691_400_000, c: "94300.0" }), // newer bar
      makeCandle({ t: 1_735_690_500_000, c: "94210.0" }), // forming bar update (first)
      makeCandle({ t: 1_735_690_500_000, c: "94225.5" }), // forming bar update (latest)
    ];

    const flushed = mergeBufferedLiveCandles(buffered, snapshotLastTime);
    expect(flushed.updates.map((u) => [u.time, u.close])).toEqual([
      [1_735_690_500, 94225.5],
      [1_735_691_400, 94300],
    ]);
    expect(flushed.nextLastTime).toBe(1_735_691_400);
    expect(flushed.latestClose).toBe("94300.0");

    // Empty snapshot (lastCommittedTime === null) accepts all valid sorted ticks
    const emptySnapshotFlush = mergeBufferedLiveCandles(
      [makeCandle({ t: 1_735_689_600_000, c: "94010.0" })],
      null,
    );
    expect(emptySnapshotFlush.updates).toHaveLength(1);
    expect(emptySnapshotFlush.nextLastTime).toBe(1_735_689_600);
  });
});
