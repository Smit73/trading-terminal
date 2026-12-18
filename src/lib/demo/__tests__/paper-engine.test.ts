import { describe, expect, it } from "vitest";
import {
  DEMO_WALLET_APPROVAL_DISABLED_ERROR,
  createDemoTradingAdapter,
} from "@/lib/execution/demo-adapter";
import { parseHyperliquidConfig, shouldAutoEnableDemoMode } from "@/lib/hyperliquid/config";
import type { ValidatedPerpAssetCtx } from "@/lib/hyperliquid/schemas";
import { buildClosePositionPayload, buildPerpOrderPayload } from "@/lib/math/order-builder";
import {
  INITIAL_DEMO_BALANCE_USD,
  cancelPaperOrder,
  computePaperLiquidationPrice,
  createInitialPaperAccount,
  derivePaperClearinghouseState,
  evaluateDemoMarketTick,
  executePaperOrder,
  updatePaperLeverage,
  type PaperMarketQuote,
} from "../paper-engine";

function makeCtx(markPx: string): ValidatedPerpAssetCtx {
  return {
    prevDayPx: markPx,
    dayNtlVlm: "1000000",
    markPx,
    funding: "0.0001",
    openInterest: "100",
    oraclePx: markPx,
  };
}

const BTC_QUOTE: PaperMarketQuote = {
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 50,
  onlyIsolated: false,
  markPx: "80000",
  bestBidPx: "79995",
  bestAskPx: "80005",
};

describe("Paper Trading Engine (decimal.js)", () => {
  it("executes Market IoC Long with atomic normalTpsl, computes live PnL, and triggers TP cleanly", () => {
    const start = createInitialPaperAccount();
    const contexts = { BTC: makeCtx("80000") };

    const built = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "market",
      baseSize: "0.1", // ~$8,000 notional at 5x -> $1,600 margin
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: false,
      takeProfitPx: "88000",
      stopLossPx: "76000",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const exec = executePaperOrder({
      state: start,
      payload: built.payload,
      quote: BTC_QUOTE,
      contextsByCoin: contexts,
      nowMs: 1_700_000_000_000,
    });
    expect(exec.ok).toBe(true);
    if (!exec.ok) return;

    // Filled at bestAsk = 80005, both TP and SL triggers created
    expect(exec.analysis.entryFilledSize).toBe("0.1");
    expect(exec.analysis.entryAvgPx).toBe("80005");
    expect(exec.nextState.positions["BTC"]?.szi).toBe("0.1");
    expect(exec.nextState.openOrders).toHaveLength(2);
    expect(exec.nextState.fills).toHaveLength(1);

    // Price moves up to 84000 -> unrealized PnL = (84000 - 80005) * 0.1 = +$399.50
    const midSnapshot = derivePaperClearinghouseState(exec.nextState, { BTC: makeCtx("84000") });
    expect(midSnapshot.assetPositions[0]?.position.unrealizedPnl).toBe("399.50");

    // Price hits TP @ 88000 -> TP triggers, closes position, and cancels sibling SL!
    const tick = evaluateDemoMarketTick({
      state: exec.nextState,
      contextsByCoin: { BTC: makeCtx("88000") },
      nowMs: 1_700_000_060_000,
    });
    expect(tick.mutated).toBe(true);
    expect(tick.nextState.positions["BTC"]).toBeUndefined();
    expect(tick.nextState.openOrders).toHaveLength(0);
    expect(tick.nextState.fills).toHaveLength(2);
    expect(tick.events[0]?.message).toContain("Take Profit");

    // Realized PnL = (88000 - 80005) * 0.1 = +$799.50 minus entry+exit taker fees (~$7.56)
    const closedSnapshot = derivePaperClearinghouseState(tick.nextState, { BTC: makeCtx("88000") });
    expect(Number(closedSnapshot.marginSummary.accountValue)).toBeGreaterThan(10_790);
    expect(Number(closedSnapshot.marginSummary.accountValue)).toBeLessThan(10_795);
  });

  it("rejects Post-Only (ALO) crossing book, rests valid Limit order, fills on live tick, and supports Cancel", () => {
    const start = createInitialPaperAccount();
    const contexts = { BTC: makeCtx("80000") };

    // Crossing ALO Buy @ 80100 (> bestAsk 80005) -> rejected
    const crossingAlo = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "limit",
      baseSize: "0.05",
      limitPrice: "80100",
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: true,
    });
    expect(crossingAlo.ok).toBe(true);
    if (!crossingAlo.ok) return;

    const rejected = executePaperOrder({
      state: start,
      payload: crossingAlo.payload,
      quote: BTC_QUOTE,
      contextsByCoin: contexts,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error).toContain("Post-Only (ALO)");
    }

    // Crossing ALO Sell @ 79900 (< bestBid 79995) -> rejected
    const crossingAloSell = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: false,
      orderType: "limit",
      baseSize: "0.05",
      limitPrice: "79900",
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: true,
    });
    expect(crossingAloSell.ok).toBe(true);
    if (!crossingAloSell.ok) return;

    const rejectedSell = executePaperOrder({
      state: start,
      payload: crossingAloSell.payload,
      quote: BTC_QUOTE,
      contextsByCoin: contexts,
    });
    expect(rejectedSell.ok).toBe(false);
    if (!rejectedSell.ok) {
      expect(rejectedSell.error).toContain("Post-Only (ALO)");
    }

    // Resting ALO Buy @ 78000 with TP queued
    const restingAlo = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "limit",
      baseSize: "0.05",
      limitPrice: "78000",
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: true,
      takeProfitPx: "85000",
    });
    expect(restingAlo.ok).toBe(true);
    if (!restingAlo.ok) return;

    const placed = executePaperOrder({
      state: start,
      payload: restingAlo.payload,
      quote: BTC_QUOTE,
      contextsByCoin: contexts,
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(placed.nextState.openOrders).toHaveLength(1);
    const oid = placed.nextState.openOrders[0]!.oid;

    // Verify cancel removes it cleanly
    const canceled = cancelPaperOrder(placed.nextState, oid);
    expect(canceled.openOrders).toHaveLength(0);

    // Verify price dipping to 77950 fills the resting limit at 78000 (maker fee) & activates queued TP
    const filledTick = evaluateDemoMarketTick({
      state: placed.nextState,
      contextsByCoin: { BTC: makeCtx("77950") },
    });
    expect(filledTick.mutated).toBe(true);
    expect(filledTick.nextState.positions["BTC"]?.entryPx).toBe("78000");
    expect(filledTick.nextState.openOrders).toHaveLength(1);
    expect(filledTick.nextState.openOrders[0]?.isTrigger).toBe(true);
    expect(filledTick.nextState.openOrders[0]?.triggerPx).toBe("85000");
    expect(filledTick.nextState.fills[0]?.crossed).toBe(false);
  });

  it("supports 1-click reduce-only Close on an open Short position", () => {
    const start = createInitialPaperAccount();
    const contexts = { BTC: makeCtx("80000") };

    const openShort = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: false,
      orderType: "market",
      baseSize: "0.1",
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: false,
    });
    expect(openShort.ok).toBe(true);
    if (!openShort.ok) return;

    const opened = executePaperOrder({
      state: start,
      payload: openShort.payload,
      quote: BTC_QUOTE,
      contextsByCoin: contexts,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.nextState.positions["BTC"]?.szi).toBe("-0.1");

    const closeBuilt = buildClosePositionPayload({
      assetIndex: 0,
      signedPositionSize: "-0.1",
      markPrice: "78000",
      szDecimals: 5,
    });
    expect(closeBuilt.ok).toBe(true);
    if (!closeBuilt.ok) return;

    const closed = executePaperOrder({
      state: opened.nextState,
      payload: closeBuilt.payload,
      quote: { ...BTC_QUOTE, markPx: "78000", bestBidPx: "77995", bestAskPx: "78005" },
      contextsByCoin: { BTC: makeCtx("78000") },
    });
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    expect(closed.nextState.positions["BTC"]).toBeUndefined();
    expect(Number(closed.nextState.fills[0]?.closedPnl)).toBeCloseTo(199, 0);
  });

  it("Isolated margin liquidation forfeits ONLY that position's isolated margin and preserves remaining paper equity", () => {
    let state = createInitialPaperAccount();
    state = updatePaperLeverage(state, {
      coin: "BTC",
      isCross: false,
      leverage: 10,
      onlyIsolated: false,
      maxLeverage: 50,
    });

    // Open 10x Isolated Long BTC: 0.0625 BTC @ $80,000 = $5,000 notional -> $500 isolated margin
    const openIso = buildPerpOrderPayload({
      assetIndex: 0,
      szDecimals: 5,
      isLong: true,
      orderType: "market",
      baseSize: "0.0625",
      referencePrice: "80000",
      slippagePct: "0.5",
      reduceOnly: false,
      postOnly: false,
    });
    expect(openIso.ok).toBe(true);
    if (!openIso.ok) return;

    const opened = executePaperOrder({
      state,
      payload: openIso.payload,
      quote: { ...BTC_QUOTE, bestAskPx: "80000", bestBidPx: "80000" },
      contextsByCoin: { BTC: makeCtx("80000") },
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const pos = opened.nextState.positions["BTC"]!;
    expect(pos.marginMode).toBe("isolated");
    expect(Number(pos.isolatedMarginUsd)).toBeCloseTo(500, 2);

    // Remaining cross cash = 10000 - 500 (isolated margin) - 2.25 (taker fee) = 9497.75
    const cashBeforeLiq = opened.nextState.availableCashUsd;
    expect(Number(cashBeforeLiq)).toBeCloseTo(9497.75, 2);

    const liqPx = computePaperLiquidationPrice(pos, opened.nextState, { BTC: "80000" });
    expect(liqPx).not.toBeNull();
    // 10x isolated long at $80,000 with 1% MMR (50x maxLev) liquidates around ~$72,727
    expect(Number(liqPx)).toBeGreaterThan(72_000);
    expect(Number(liqPx)).toBeLessThan(74_000);

    // Crash BTC straight down to $50,000 -> triggers Isolated liquidation
    const afterLiq = evaluateDemoMarketTick({
      state: opened.nextState,
      contextsByCoin: { BTC: makeCtx("50000") },
    });
    expect(afterLiq.mutated).toBe(true);
    expect(afterLiq.nextState.positions["BTC"]).toBeUndefined();
    expect(afterLiq.events[0]?.severity).toBe("danger");

    // CRITICAL INVARIANT: Remaining $9,497.75 paper equity is 100% preserved (only $500 isolated margin lost!)
    expect(afterLiq.nextState.availableCashUsd).toBe(cashBeforeLiq);
    const snap = derivePaperClearinghouseState(afterLiq.nextState, { BTC: makeCtx("50000") });
    expect(snap.marginSummary.accountValue).toBe("9497.75");
    expect(snap.withdrawable).toBe("9497.75");
  });

  it("resolves ?demo=1 query param and NEXT_PUBLIC_DEFAULT_DEMO_MODE safely (defaulting to false locally)", () => {
    const defaultCfg = parseHyperliquidConfig({});
    expect(defaultCfg.defaultDemoMode).toBe(false);
    expect(defaultCfg.network).toBe("testnet");

    const envDemoCfg = parseHyperliquidConfig({ NEXT_PUBLIC_DEFAULT_DEMO_MODE: "true" });
    expect(envDemoCfg.defaultDemoMode).toBe(true);

    expect(shouldAutoEnableDemoMode({ search: "", defaultDemoMode: false })).toBe(false);
    expect(shouldAutoEnableDemoMode({ search: "?demo=1", defaultDemoMode: false })).toBe(true);
    expect(shouldAutoEnableDemoMode({ search: "?demo=true", defaultDemoMode: false })).toBe(true);
    expect(shouldAutoEnableDemoMode({ search: "?demo=0", defaultDemoMode: true })).toBe(false);
    expect(shouldAutoEnableDemoMode({ search: "", defaultDemoMode: true })).toBe(true);
  });

  it("hard-disables real wallet approval actions inside DemoTradingAdapter", async () => {
    const adapter = createDemoTradingAdapter();
    expect(adapter.mode).toBe("demo");
    expect(INITIAL_DEMO_BALANCE_USD).toBe("10000");

    await expect(
      adapter.approveSessionAgent({
        metadata: {
          agentAddress: "0x1111111111111111111111111111111111111111",
          agentName: "perpsui",
          expiresAtMs: Date.now() + 1000,
          ownerAddress: "0x2222222222222222222222222222222222222222",
        },
      }),
    ).rejects.toThrow(DEMO_WALLET_APPROVAL_DISABLED_ERROR);

    await expect(
      adapter.approveBuilderFee({
        builderAddress: "0x1111111111111111111111111111111111111111",
        feeTenthsBps: 10,
        maxFeeRatePercent: "0.01%",
      }),
    ).rejects.toThrow(DEMO_WALLET_APPROVAL_DISABLED_ERROR);
  });
});
