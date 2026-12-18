import { describe, expect, it } from "vitest";
import {
  CANDLE_INTERVAL_MS,
  HYPERLIQUID_MAX_CANDLES_PER_SNAPSHOT,
  computeInitialVisibleLogicalRange,
  getCandleSnapshotWindow,
} from "../candles";
import { CANDLE_INTERVALS } from "../schemas";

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
