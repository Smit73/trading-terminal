import { describe, expect, it } from "vitest";
import { buildCorePerpUniverse, filterCorePerpMarkets } from "../universe";

describe("core perp universe indexing & filtering", () => {
  const sampleUniverse = [
    { name: "BTC", szDecimals: 5, maxLeverage: 50 },
    { name: "DELISTED_OLD", szDecimals: 2, maxLeverage: 10, isDelisted: true },
    { name: "ETH", szDecimals: 4, maxLeverage: 50 },
    { name: "xyz:HIP3_BTC", szDecimals: 5, maxLeverage: 20 },
    { name: "MEME", szDecimals: 0, maxLeverage: 5, onlyIsolated: true },
    { name: "SOL", szDecimals: 2, maxLeverage: 20 },
    { name: "STRICT", szDecimals: 1, maxLeverage: 3, marginMode: "strictIsolated" as const },
  ];

  const sampleCtxs = [
    {
      prevDayPx: "80000",
      dayNtlVlm: "900000000",
      markPx: "81000",
      funding: "0.0001",
      openInterest: "1000",
      oraclePx: "81000",
    },
    { prevDayPx: "1", dayNtlVlm: "0", markPx: "1", funding: "0", openInterest: "0", oraclePx: "1" },
    {
      prevDayPx: "3000",
      dayNtlVlm: "500000000",
      markPx: "3050",
      funding: "0.0001",
      openInterest: "2000",
      oraclePx: "3050",
    },
    {
      prevDayPx: "80000",
      dayNtlVlm: "9999999999",
      markPx: "81000",
      funding: "0.0001",
      openInterest: "50",
      oraclePx: "81000",
    },
    {
      prevDayPx: "0.5",
      dayNtlVlm: "25000000",
      markPx: "0.55",
      funding: "0.0002",
      openInterest: "50000",
      oraclePx: "0.55",
    },
    {
      prevDayPx: "180",
      dayNtlVlm: "300000000",
      markPx: "185",
      funding: "0.0001",
      openInterest: "10000",
      oraclePx: "185",
    },
    {
      prevDayPx: "10",
      dayNtlVlm: "5000000",
      markPx: "10.5",
      funding: "-0.0001",
      openInterest: "1000",
      oraclePx: "10.5",
    },
  ];

  it("preserves original meta.universe index BEFORE filtering delisted and non-core HIP-3 assets", () => {
    const built = buildCorePerpUniverse(sampleUniverse, sampleCtxs);

    expect(built.byCoin["DELISTED_OLD"]).toBeUndefined();
    expect(built.byCoin["xyz:HIP3_BTC"]).toBeUndefined();

    // Critical off-by-one check: ETH is raw index 2, MEME is 4, SOL is 5, STRICT is 6
    expect(built.byCoin["BTC"]?.assetIndex).toBe(0);
    expect(built.byCoin["ETH"]?.assetIndex).toBe(2);
    expect(built.byCoin["MEME"]?.assetIndex).toBe(4);
    expect(built.byCoin["SOL"]?.assetIndex).toBe(5);
    expect(built.byCoin["STRICT"]?.assetIndex).toBe(6);

    expect(built.byAssetIndex[5]?.coin).toBe("SOL");
    expect(built.contextsByCoin["SOL"]?.markPx).toBe("185");
  });

  it("pins BTC, ETH, SOL first and sorts remaining markets by 24h volume descending", () => {
    const built = buildCorePerpUniverse(sampleUniverse, sampleCtxs);
    expect(built.markets.map((m) => m.coin)).toEqual(["BTC", "ETH", "SOL", "MEME", "STRICT"]);
  });

  it("captures isolated-only constraints across both legacy onlyIsolated and marginMode fields", () => {
    const built = buildCorePerpUniverse(sampleUniverse, sampleCtxs);
    expect(built.byCoin["BTC"]?.onlyIsolated).toBe(false);
    expect(built.byCoin["MEME"]?.onlyIsolated).toBe(true);
    expect(built.byCoin["STRICT"]?.onlyIsolated).toBe(true);
  });

  it("filters markets cleanly by coin or display symbol", () => {
    const built = buildCorePerpUniverse(sampleUniverse, sampleCtxs);
    expect(filterCorePerpMarkets(built.markets, "sol").map((m) => m.coin)).toEqual(["SOL"]);
    expect(filterCorePerpMarkets(built.markets, "MEME-PERP").map((m) => m.coin)).toEqual(["MEME"]);
  });
});
