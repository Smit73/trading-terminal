import { describe, expect, it } from "vitest";
import {
  analyzeOrderExecutionStatuses,
  buildClosePositionPayload,
  buildPerpOrderPayload,
  clampAssetConstraints,
  validateTpSlPrices,
} from "../order-builder";

describe("order-builder execution safety invariants", () => {
  it("builds a Market IoC order with clamped slippage, rounded-DOWN size, and optional builder", () => {
    const result = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "market",
      baseSize: "0.012349",
      referencePrice: "80000",
      slippagePct: "10", // Must clamp to 5%
      reduceOnly: false,
      postOnly: false,
      builder: {
        b: "0x1111111111111111111111111111111111111111",
        f: 10,
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.payload.grouping).toBe("na");
    expect(result.payload.orders).toHaveLength(1);
    expect(result.payload.orders[0]).toEqual({
      a: 0,
      b: true,
      p: "84000", // 80000 * 1.05 (clamped from 10% -> 5%)
      s: "0.01234", // Rounded DOWN from 0.012349
      r: false,
      t: { limit: { tif: "Ioc" } },
    });
    expect(result.payload.builder).toEqual({
      b: "0x1111111111111111111111111111111111111111",
      f: 10,
    });
  });

  it("builds an atomic normalTpsl bracket with hardcoded r:true and 8% worst-acceptable market stop bounds", () => {
    const result = buildPerpOrderPayload({
      assetIndex: 1,
      szDecimals: 4,
      isLong: true,
      orderType: "limit",
      baseSize: "0.5",
      limitPrice: "3000",
      referencePrice: "3010",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: true,
      takeProfitPx: "3500",
      stopLossPx: "2800",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.payload.grouping).toBe("normalTpsl");
    expect(result.expectedChildCount).toBe(2);
    expect(result.payload.orders).toHaveLength(3);

    const [entry, tp, sl] = result.payload.orders;
    expect(entry?.t).toEqual({ limit: { tif: "Alo" } });
    expect(entry?.r).toBe(false);

    // TP & SL close a Long -> side b = false, r = true hardcoded, p = trigger * 0.92
    expect(tp).toEqual({
      a: 1,
      b: false,
      p: "3220",
      s: "0.5",
      r: true,
      t: { trigger: { isMarket: true, triggerPx: "3500", tpsl: "tp" } },
    });
    expect(sl).toEqual({
      a: 1,
      b: false,
      p: "2576",
      s: "0.5",
      r: true,
      t: { trigger: { isMarket: true, triggerPx: "2800", tpsl: "sl" } },
    });
  });

  it("rejects inverted TP/SL prices relative to side and entry/mark", () => {
    expect(
      validateTpSlPrices({
        isLong: true,
        referencePrice: "100",
        takeProfitPx: "99",
      }).valid,
    ).toBe(false);
    expect(
      validateTpSlPrices({
        isLong: true,
        referencePrice: "100",
        stopLossPx: "101",
      }).valid,
    ).toBe(false);
    expect(
      validateTpSlPrices({
        isLong: false,
        referencePrice: "100",
        takeProfitPx: "101",
      }).valid,
    ).toBe(false);
    expect(
      validateTpSlPrices({
        isLong: false,
        referencePrice: "100",
        stopLossPx: "99",
      }).valid,
    ).toBe(false);
    expect(
      validateTpSlPrices({
        isLong: false,
        referencePrice: "100",
        takeProfitPx: "90",
        stopLossPx: "110",
      }).valid,
    ).toBe(true);
  });

  it("enforces $10 minimum notional on opens and rejects Post-Only on Market orders", () => {
    const belowMin = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "market",
      baseSize: "0.0001", // $8 at $80,000
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: false,
    });
    expect(belowMin.ok).toBe(false);

    const postOnlyMarket = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "market",
      baseSize: "0.01",
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: true,
    });
    expect(postOnlyMarket.ok).toBe(false);
  });

  it("hardcodes reduceOnly=true and omits builder on 1-click Position Close even below $10", () => {
    // Closing a Short (-0.00005 BTC = $4 notional) -> must Buy with r:true, no builder
    const close = buildClosePositionPayload({
      assetIndex: 0,
      signedPositionSize: "-0.00005",
      markPrice: "80000",
      szDecimals: 5,
    });

    expect(close.ok).toBe(true);
    if (!close.ok) return;

    expect(close.closeSideIsBuy).toBe(true);
    expect(close.payload.builder).toBeUndefined();
    expect(close.payload.orders[0]).toEqual({
      a: 0,
      b: true,
      p: "81600", // 2% default close slippage
      s: "0.00005",
      r: true,
      t: { limit: { tif: "Ioc" } },
    });
  });

  it("enforces onlyIsolated and clamps leverage to maxLeverage on market switch", () => {
    expect(
      clampAssetConstraints({
        requestedLeverage: 50,
        requestedMarginMode: "cross",
        maxLeverage: 10,
        onlyIsolated: true,
      }),
    ).toEqual({
      leverage: 10,
      marginMode: "isolated",
      isolatedForced: true,
      leverageClamped: true,
    });

    expect(
      clampAssetConstraints({
        requestedLeverage: 5,
        requestedMarginMode: "cross",
        maxLeverage: 20,
        onlyIsolated: false,
      }),
    ).toEqual({
      leverage: 5,
      marginMode: "cross",
      isolatedForced: false,
      leverageClamped: false,
    });
  });

  it("alerts immediately if a normalTpsl IOC entry partially fills or loses TP/SL legs", () => {
    // Scenario 1: Partial fill on IOC normalTpsl
    const partial = analyzeOrderExecutionStatuses({
      requestedEntrySize: "1",
      isNormalTpsl: true,
      isIocEntry: true,
      expectedChildCount: 2,
      statuses: [
        { filled: { totalSz: "0.4", avgPx: "3000", oid: 101 } },
        "waitingForTrigger",
        "waitingForTrigger",
      ],
    });
    expect(partial.unprotectedPosition).toBe(true);
    expect(partial.severity).toBe("danger");

    // Scenario 2: Full fill on IOC entry, but SL leg returned an error
    const slFailed = analyzeOrderExecutionStatuses({
      requestedEntrySize: "1",
      isNormalTpsl: true,
      isIocEntry: true,
      expectedChildCount: 2,
      statuses: [
        { filled: { totalSz: "1", avgPx: "3000", oid: 102 } },
        "waitingForTrigger",
        { error: "Trigger price invalid" },
      ],
    });
    expect(slFailed.unprotectedPosition).toBe(true);
    expect(slFailed.childErrors).toEqual(["Trigger price invalid"]);

    // Scenario 3: Clean full fill with both TP & SL confirmed
    const clean = analyzeOrderExecutionStatuses({
      requestedEntrySize: "1",
      isNormalTpsl: true,
      isIocEntry: true,
      expectedChildCount: 2,
      statuses: [
        { filled: { totalSz: "1", avgPx: "3000", oid: 103 } },
        "waitingForTrigger",
        "waitingForTrigger",
      ],
    });
    expect(clean.unprotectedPosition).toBe(false);
    expect(clean.severity).toBe("success");
  });
});
