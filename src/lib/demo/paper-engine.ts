import Decimal from "decimal.js";
import type {
  ValidatedClearinghouseState,
  ValidatedFrontendOpenOrder,
  ValidatedPerpAssetCtx,
  ValidatedUserFill,
} from "@/lib/hyperliquid/schemas";
import type {
  OrderExecutionAnalysis,
  PerpOrderSubmission,
  PerpOrderWire,
} from "@/lib/math/order-builder";
import {
  decimalToCanonicalString,
  formatPerpSize,
  parseDecimal,
  parsePositiveDecimal,
} from "@/lib/math/precision";
import { DEFAULT_MAKER_FEE_BPS, DEFAULT_TAKER_FEE_BPS } from "@/lib/math/preview";

/** Starting simulated USDC balance for Portfolio Demo Mode (`$10,000`). */
export const INITIAL_DEMO_BALANCE_USD = "10000";

/** Synthetic read-only placeholder address shown strictly inside Paper Demo account views. */
export const DEMO_PAPER_ADDRESS = "0x000000000000000000000000000000000000dE30" as const;

const TAKER_FEE_RATE = new Decimal(DEFAULT_TAKER_FEE_BPS).div(10_000);
const MAKER_FEE_RATE = new Decimal(DEFAULT_MAKER_FEE_BPS).div(10_000);

/** Per-coin simulated leverage and margin mode preference. */
export interface PaperLeverageSetting {
  isCross: boolean;
  leverage: number;
}

/** Open simulated perpetual position with exact decimal strings and segregated isolated margin. */
export interface PaperPosition {
  coin: string;
  assetIndex: number;
  szDecimals: number;
  /** Signed size (`> 0` Long, `< 0` Short). */
  szi: string;
  entryPx: string;
  marginMode: "cross" | "isolated";
  leverage: number;
  maxLeverage: number;
  /** Segregated collateral locked exclusively inside this position when `marginMode === "isolated"`. */
  isolatedMarginUsd: string;
}

/** Linked child TP/SL trigger queued on a resting entry Limit order until that entry fills. */
export interface QueuedPaperChildOrder {
  coin: string;
  assetIndex: number;
  szDecimals: number;
  side: "B" | "A";
  limitPx: string;
  triggerPx: string;
  sz: string;
  tpsl: "tp" | "sl";
}

/** Active resting Limit or Trigger TP/SL order in the paper matching engine. */
export interface PaperOpenOrder extends ValidatedFrontendOpenOrder {
  assetIndex: number;
  szDecimals: number;
  tpsl?: "tp" | "sl";
  /** Attached `normalTpsl` trigger legs activated once this resting Limit entry fills. */
  pendingChildren?: QueuedPaperChildOrder[];
}

/** Complete serializable client-side paper trading account state. */
export interface PaperAccountState {
  /** Free cross-pool cash balance in USDC (isolated position margins are segregated separately). */
  availableCashUsd: string;
  positions: Record<string, PaperPosition>;
  openOrders: PaperOpenOrder[];
  fills: ValidatedUserFill[];
  leverageByCoin: Record<string, PaperLeverageSetting>;
  nextOid: number;
  nextTid: number;
}

/** Market quote snapshot passed into paper execution or tick evaluation. */
export interface PaperMarketQuote {
  coin: string;
  assetIndex: number;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  markPx: string;
  bestBidPx?: string;
  bestAskPx?: string;
}

/** Event emitted by background tick evaluation (limit fills, TP/SL triggers, liquidations). */
export interface PaperEngineEvent {
  severity: "info" | "success" | "warning" | "danger";
  message: string;
  persistent?: boolean;
}

/** Creates a fresh `$10,000.00` paper account with zero positions, orders, or fills. */
export function createInitialPaperAccount(): PaperAccountState {
  return {
    availableCashUsd: INITIAL_DEMO_BALANCE_USD,
    positions: {},
    openOrders: [],
    fills: [],
    leverageByCoin: {},
    nextOid: 100_001,
    nextTid: 500_001,
  };
}

function getEffectiveLeverage(
  state: PaperAccountState,
  quote: Pick<PaperMarketQuote, "coin" | "maxLeverage" | "onlyIsolated">,
): PaperLeverageSetting {
  const existing = state.leverageByCoin[quote.coin];
  const rawLev = existing?.leverage ?? Math.min(5, quote.maxLeverage);
  const clampedLev = Math.min(Math.max(1, quote.maxLeverage), Math.max(1, rawLev));
  const isCross = quote.onlyIsolated ? false : (existing?.isCross ?? true);
  return { isCross, leverage: clampedLev };
}

function computePositionUnrealizedPnl(pos: PaperPosition, markPx: Decimal): Decimal {
  const szi = new Decimal(pos.szi);
  const entry = new Decimal(pos.entryPx);
  return markPx.minus(entry).mul(szi);
}

/**
 * Computes maintenance margin rate (`MMR = 1 / (2 * maxLeverage)`) and liquidation price for
 * a single paper position.
 *
 * - **Isolated:** Uses ONLY `pos.isolatedMarginUsd`, completely independent of `availableCashUsd`.
 * - **Cross:** Incorporates free cross collateral (`availableCashUsd` minus other cross margins/PnL).
 */
export function computePaperLiquidationPrice(
  pos: PaperPosition,
  state: PaperAccountState,
  markByCoin: Record<string, string>,
): string | null {
  const szi = new Decimal(pos.szi);
  if (szi.isZero()) return null;

  const absSz = szi.abs();
  const entry = new Decimal(pos.entryPx);
  const isLong = szi.gt(0);
  const mmr = new Decimal(1).div(new Decimal(2).mul(Math.max(1, pos.maxLeverage)));

  let collateralForPosition: Decimal;
  if (pos.marginMode === "isolated") {
    collateralForPosition = new Decimal(pos.isolatedMarginUsd);
  } else {
    // Cross collateral backing this position = free cross cash + unrealized PnL of OTHER cross positions - maintenance margin of OTHER cross positions
    let crossPool = new Decimal(state.availableCashUsd);
    for (const other of Object.values(state.positions)) {
      if (other.coin === pos.coin || other.marginMode !== "cross") continue;
      const otherMark = parsePositiveDecimal(markByCoin[other.coin] ?? other.entryPx);
      if (otherMark === null) continue;
      const otherPnl = computePositionUnrealizedPnl(other, otherMark);
      const otherNotional = new Decimal(other.szi).abs().mul(otherMark);
      const otherMmr = new Decimal(1).div(new Decimal(2).mul(Math.max(1, other.maxLeverage)));
      crossPool = crossPool.plus(otherPnl).minus(otherNotional.mul(otherMmr));
    }
    collateralForPosition = Decimal.max(0, crossPool);
  }

  // Solve: collateral + (liq - entry) * szi = |szi| * liq * mmr
  // Long (szi > 0): liq * (1 - mmr) = entry - collateral / absSz
  // Short (szi < 0): liq * (1 + mmr) = entry + collateral / absSz
  const marginPerUnit = collateralForPosition.div(absSz);
  const liq = isLong
    ? entry.minus(marginPerUnit).div(new Decimal(1).minus(mmr))
    : entry.plus(marginPerUnit).div(new Decimal(1).plus(mmr));

  if (liq.lte(0)) {
    return null;
  }
  return decimalToCanonicalString(liq.toSignificantDigits(5, Decimal.ROUND_HALF_UP));
}

/**
 * Projects internal paper account state and live Mainnet asset contexts into an exact
 * {@link ValidatedClearinghouseState} so `AccountDrawer`, `OrderTicket`, and `CandlestickChart`
 * consume identical types in both Live and Paper Demo modes.
 */
export function derivePaperClearinghouseState(
  state: PaperAccountState,
  contextsByCoin: Record<string, ValidatedPerpAssetCtx>,
  nowMs: number = Date.now(),
): ValidatedClearinghouseState {
  const markByCoin: Record<string, string> = {};
  for (const [coin, ctx] of Object.entries(contextsByCoin)) {
    markByCoin[coin] = ctx.markPx;
  }

  let totalNtlPos = new Decimal(0);
  let crossNtlPos = new Decimal(0);
  let crossMarginUsed = new Decimal(0);
  let isolatedMarginUsed = new Decimal(0);
  let crossUnrealizedPnl = new Decimal(0);
  let isolatedEquity = new Decimal(0);
  let crossMaintenanceMarginUsed = new Decimal(0);

  const assetPositions: ValidatedClearinghouseState["assetPositions"] = [];

  for (const pos of Object.values(state.positions)) {
    const szi = new Decimal(pos.szi);
    if (szi.isZero()) continue;

    const mark =
      parsePositiveDecimal(markByCoin[pos.coin] ?? pos.entryPx) ?? new Decimal(pos.entryPx);
    const absSz = szi.abs();
    const positionValue = absSz.mul(mark);
    const unrealizedPnl = computePositionUnrealizedPnl(pos, mark);
    const initialMargin =
      pos.marginMode === "isolated"
        ? new Decimal(pos.isolatedMarginUsd)
        : positionValue.div(pos.leverage);

    const mmr = new Decimal(1).div(new Decimal(2).mul(Math.max(1, pos.maxLeverage)));
    const roe = initialMargin.gt(0) ? unrealizedPnl.div(initialMargin) : new Decimal(0);
    const liquidationPx = computePaperLiquidationPrice(pos, state, markByCoin);

    totalNtlPos = totalNtlPos.plus(positionValue);

    if (pos.marginMode === "isolated") {
      isolatedMarginUsed = isolatedMarginUsed.plus(initialMargin);
      isolatedEquity = isolatedEquity.plus(Decimal.max(0, initialMargin.plus(unrealizedPnl)));
    } else {
      crossNtlPos = crossNtlPos.plus(positionValue);
      crossMarginUsed = crossMarginUsed.plus(initialMargin);
      crossUnrealizedPnl = crossUnrealizedPnl.plus(unrealizedPnl);
      crossMaintenanceMarginUsed = crossMaintenanceMarginUsed.plus(positionValue.mul(mmr));
    }

    assetPositions.push({
      type: "oneWay",
      position: {
        coin: pos.coin,
        szi: pos.szi,
        leverage:
          pos.marginMode === "isolated"
            ? {
                type: "isolated",
                value: pos.leverage,
                rawUsd: pos.isolatedMarginUsd,
              }
            : {
                type: "cross",
                value: pos.leverage,
              },
        entryPx: pos.entryPx,
        positionValue: positionValue.toFixed(2, Decimal.ROUND_HALF_UP),
        unrealizedPnl: unrealizedPnl.toFixed(2, Decimal.ROUND_HALF_UP),
        returnOnEquity: roe.toFixed(4, Decimal.ROUND_HALF_UP),
        liquidationPx,
        marginUsed: initialMargin.toFixed(2, Decimal.ROUND_HALF_UP),
        maxLeverage: pos.maxLeverage,
      },
    });
  }

  const freeCash = new Decimal(state.availableCashUsd);
  const crossAccountValue = Decimal.max(0, freeCash.plus(crossUnrealizedPnl));
  const totalAccountValue = Decimal.max(0, crossAccountValue.plus(isolatedEquity));
  const totalMarginUsed = crossMarginUsed.plus(isolatedMarginUsed);
  // Available margin for new orders = cross cash + unrealized PnL (or capped at freeCash for safety) - cross margin used
  const withdrawable = Decimal.max(0, crossAccountValue.minus(crossMarginUsed));

  return {
    marginSummary: {
      accountValue: totalAccountValue.toFixed(2, Decimal.ROUND_HALF_UP),
      totalNtlPos: totalNtlPos.toFixed(2, Decimal.ROUND_HALF_UP),
      totalRawUsd: freeCash.toFixed(2, Decimal.ROUND_HALF_UP),
      totalMarginUsed: totalMarginUsed.toFixed(2, Decimal.ROUND_HALF_UP),
    },
    crossMarginSummary: {
      accountValue: crossAccountValue.toFixed(2, Decimal.ROUND_HALF_UP),
      totalNtlPos: crossNtlPos.toFixed(2, Decimal.ROUND_HALF_UP),
      totalRawUsd: freeCash.toFixed(2, Decimal.ROUND_HALF_UP),
      totalMarginUsed: crossMarginUsed.toFixed(2, Decimal.ROUND_HALF_UP),
    },
    crossMaintenanceMarginUsed: crossMaintenanceMarginUsed.toFixed(2, Decimal.ROUND_HALF_UP),
    withdrawable: withdrawable.toFixed(2, Decimal.ROUND_HALF_UP),
    assetPositions,
    time: nowMs,
  };
}

function makeSyntheticHash(tid: number): string {
  return `0x${tid.toString(16).padStart(64, "0")}`;
}

function applyPaperFill(params: {
  state: PaperAccountState;
  quote: Pick<
    PaperMarketQuote,
    "coin" | "assetIndex" | "szDecimals" | "maxLeverage" | "onlyIsolated"
  >;
  isBuy: boolean;
  requestedSize: string;
  fillPx: string;
  reduceOnly: boolean;
  isTaker: boolean;
  oid: number;
  nowMs: number;
  contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
  dirOverride?: string;
}):
  | { ok: true; nextState: PaperAccountState; filledSz: string; closedPosition: boolean }
  | { ok: false; error: string } {
  const { state, quote, isBuy, fillPx, reduceOnly, isTaker, oid, nowMs, contextsByCoin } = params;
  const fillPrice = parsePositiveDecimal(fillPx);
  let qty = parsePositiveDecimal(params.requestedSize);
  if (fillPrice === null || qty === null) {
    return { ok: false, error: "Invalid fill size or price." };
  }

  const existing = state.positions[quote.coin];
  const existingSzi = existing ? new Decimal(existing.szi) : new Decimal(0);

  // Enforce reduceOnly strictly: cannot open a position, cannot increase, and caps at current size.
  if (reduceOnly) {
    if (existingSzi.isZero()) {
      return { ok: false, error: "Reduce-Only order rejected: no open position to reduce." };
    }
    const reducesPosition = (existingSzi.gt(0) && !isBuy) || (existingSzi.lt(0) && isBuy);
    if (!reducesPosition) {
      return {
        ok: false,
        error: "Reduce-Only order rejected: order side would increase position.",
      };
    }
    const cappedQty = Decimal.min(qty, existingSzi.abs());
    const floored = formatPerpSize(cappedQty, quote.szDecimals);
    const parsedFloored = parsePositiveDecimal(floored);
    if (parsedFloored === null) {
      return { ok: false, error: "Reduce-Only size rounded to 0." };
    }
    qty = parsedFloored;
  }

  const effectiveSignedDelta = isBuy ? qty : qty.neg();
  const setting = getEffectiveLeverage(state, quote);
  const marginMode: "cross" | "isolated" = existing
    ? existing.marginMode
    : setting.isCross
      ? "cross"
      : "isolated";
  const leverage = existing ? existing.leverage : setting.leverage;

  const feeRate = isTaker ? TAKER_FEE_RATE : MAKER_FEE_RATE;
  const notional = qty.mul(fillPrice);
  const feeUsd = notional.mul(feeRate);

  let nextAvailableCash = new Decimal(state.availableCashUsd);
  let closedPnl = new Decimal(0);
  let dir = params.dirOverride ?? (isBuy ? "Open Long" : "Open Short");
  let nextPosition: PaperPosition | null = null;
  let closedPosition = false;

  const isSameDirectionOrFresh =
    existingSzi.isZero() ||
    (existingSzi.gt(0) && effectiveSignedDelta.gt(0)) ||
    (existingSzi.lt(0) && effectiveSignedDelta.lt(0));

  if (isSameDirectionOrFresh) {
    // Opening or adding to an existing position — verify available margin first!
    const requiredMargin = notional.div(leverage);
    const currentSnapshot = derivePaperClearinghouseState(state, contextsByCoin, nowMs);
    const availableForMargin = new Decimal(currentSnapshot.withdrawable);

    if (requiredMargin.plus(feeUsd).gt(availableForMargin)) {
      return {
        ok: false,
        error: `Insufficient paper margin: requires $${requiredMargin.plus(feeUsd).toFixed(2)} (available: $${availableForMargin.toFixed(2)}).`,
      };
    }

    const newSzi = existingSzi.plus(effectiveSignedDelta);
    const prevAbs = existingSzi.abs();
    const newAbs = newSzi.abs();
    const prevEntry = existing ? new Decimal(existing.entryPx) : fillPrice;
    const weightedEntry = existing
      ? prevEntry.mul(prevAbs).plus(fillPrice.mul(qty)).div(newAbs)
      : fillPrice;

    let nextIsolatedMargin = existing ? new Decimal(existing.isolatedMarginUsd) : new Decimal(0);
    if (marginMode === "isolated") {
      nextAvailableCash = nextAvailableCash.minus(requiredMargin).minus(feeUsd);
      nextIsolatedMargin = nextIsolatedMargin.plus(requiredMargin);
    } else {
      nextAvailableCash = nextAvailableCash.minus(feeUsd);
    }

    nextPosition = {
      coin: quote.coin,
      assetIndex: quote.assetIndex,
      szDecimals: quote.szDecimals,
      szi: decimalToCanonicalString(newSzi),
      entryPx: decimalToCanonicalString(
        weightedEntry.toSignificantDigits(6, Decimal.ROUND_HALF_UP),
      ),
      marginMode,
      leverage,
      maxLeverage: quote.maxLeverage,
      isolatedMarginUsd: nextIsolatedMargin.toFixed(6, Decimal.ROUND_HALF_UP),
    };
    dir = params.dirOverride ?? (isBuy ? "Open Long" : "Open Short");
  } else {
    // Reducing, closing, or flipping an existing position
    const prevAbs = existingSzi.abs();
    const closeQty = Decimal.min(qty, prevAbs);
    const openRemainderQty = qty.minus(closeQty);
    const prevEntry = new Decimal(existing!.entryPx);
    const wasLong = existingSzi.gt(0);

    // Realized PnL on closed slice
    closedPnl = wasLong
      ? fillPrice.minus(prevEntry).mul(closeQty)
      : prevEntry.minus(fillPrice).mul(closeQty);

    const closeProportion = closeQty.div(prevAbs);

    if (marginMode === "isolated") {
      const prevIsoMargin = new Decimal(existing!.isolatedMarginUsd);
      const releasedIsoMargin = prevIsoMargin.mul(closeProportion);
      const remainingIsoMargin = prevIsoMargin.minus(releasedIsoMargin);
      // Isolated loss cannot drain cross cash beyond its released margin
      const netReturned = Decimal.max(0, releasedIsoMargin.plus(closedPnl));
      nextAvailableCash = nextAvailableCash.plus(netReturned).minus(feeUsd);

      if (openRemainderQty.gt(0)) {
        // Flip into opposite side using same isolated mode
        const flipMargin = openRemainderQty.mul(fillPrice).div(leverage);
        if (flipMargin.gt(nextAvailableCash)) {
          return {
            ok: false,
            error: `Insufficient paper margin to flip position (requires $${flipMargin.toFixed(2)}).`,
          };
        }
        nextAvailableCash = nextAvailableCash.minus(flipMargin);
        nextPosition = {
          coin: quote.coin,
          assetIndex: quote.assetIndex,
          szDecimals: quote.szDecimals,
          szi: decimalToCanonicalString(isBuy ? openRemainderQty : openRemainderQty.neg()),
          entryPx: decimalToCanonicalString(fillPrice),
          marginMode: "isolated",
          leverage,
          maxLeverage: quote.maxLeverage,
          isolatedMarginUsd: flipMargin.toFixed(6, Decimal.ROUND_HALF_UP),
        };
        dir = params.dirOverride ?? (wasLong ? "Long > Short" : "Short > Long");
      } else if (closeQty.lt(prevAbs)) {
        const remainingSzi = existingSzi.plus(effectiveSignedDelta);
        nextPosition = {
          ...existing!,
          szi: decimalToCanonicalString(remainingSzi),
          isolatedMarginUsd: remainingIsoMargin.toFixed(6, Decimal.ROUND_HALF_UP),
        };
        dir = params.dirOverride ?? (wasLong ? "Close Long" : "Close Short");
      } else {
        nextPosition = null;
        closedPosition = true;
        dir = params.dirOverride ?? (wasLong ? "Close Long" : "Close Short");
      }
    } else {
      // Cross margin reduce/close/flip
      nextAvailableCash = Decimal.max(0, nextAvailableCash.plus(closedPnl).minus(feeUsd));

      if (openRemainderQty.gt(0)) {
        const flipMargin = openRemainderQty.mul(fillPrice).div(leverage);
        if (flipMargin.gt(nextAvailableCash)) {
          return {
            ok: false,
            error: `Insufficient paper margin to flip position (requires $${flipMargin.toFixed(2)}).`,
          };
        }
        nextPosition = {
          coin: quote.coin,
          assetIndex: quote.assetIndex,
          szDecimals: quote.szDecimals,
          szi: decimalToCanonicalString(isBuy ? openRemainderQty : openRemainderQty.neg()),
          entryPx: decimalToCanonicalString(fillPrice),
          marginMode: "cross",
          leverage,
          maxLeverage: quote.maxLeverage,
          isolatedMarginUsd: "0",
        };
        dir = params.dirOverride ?? (wasLong ? "Long > Short" : "Short > Long");
      } else if (closeQty.lt(prevAbs)) {
        const remainingSzi = existingSzi.plus(effectiveSignedDelta);
        nextPosition = {
          ...existing!,
          szi: decimalToCanonicalString(remainingSzi),
        };
        dir = params.dirOverride ?? (wasLong ? "Close Long" : "Close Short");
      } else {
        nextPosition = null;
        closedPosition = true;
        dir = params.dirOverride ?? (wasLong ? "Close Long" : "Close Short");
      }
    }
  }

  const nextPositions = { ...state.positions };
  if (nextPosition === null) {
    delete nextPositions[quote.coin];
  } else {
    nextPositions[quote.coin] = nextPosition;
  }

  // Cancel any orphaned reduceOnly / trigger orders on this coin once position is completely closed.
  const nextOpenOrders = closedPosition
    ? state.openOrders.filter((o) => !(o.coin === quote.coin && (o.reduceOnly || o.isTrigger)))
    : state.openOrders;

  const tid = state.nextTid;
  const filledSz = decimalToCanonicalString(qty);
  const newFill: ValidatedUserFill = {
    coin: quote.coin,
    px: decimalToCanonicalString(fillPrice),
    sz: filledSz,
    side: isBuy ? "B" : "A",
    time: nowMs,
    startPosition: decimalToCanonicalString(existingSzi),
    dir,
    closedPnl: closedPnl.toFixed(4, Decimal.ROUND_HALF_UP),
    hash: makeSyntheticHash(tid),
    oid,
    crossed: isTaker,
    fee: feeUsd.toFixed(4, Decimal.ROUND_HALF_UP),
    tid,
    feeToken: "USDC",
  };

  return {
    ok: true,
    filledSz,
    closedPosition,
    nextState: {
      ...state,
      availableCashUsd: nextAvailableCash.toFixed(6, Decimal.ROUND_HALF_UP),
      positions: nextPositions,
      openOrders: nextOpenOrders,
      fills: [newFill, ...state.fills].slice(0, 100),
      nextTid: tid + 1,
    },
  };
}

function buildTriggerOrderFromWire(params: {
  wire: PerpOrderWire;
  coin: string;
  szDecimals: number;
  oid: number;
  nowMs: number;
}): PaperOpenOrder | null {
  if (!("trigger" in params.wire.t)) {
    return null;
  }
  const { triggerPx, tpsl } = params.wire.t.trigger;
  const isBuy = params.wire.b;
  const isTp = tpsl === "tp";

  return {
    coin: params.coin,
    assetIndex: params.wire.a,
    szDecimals: params.szDecimals,
    side: isBuy ? "B" : "A",
    limitPx: params.wire.p,
    sz: params.wire.s,
    oid: params.oid,
    timestamp: params.nowMs,
    origSz: params.wire.s,
    triggerCondition: isTp
      ? isBuy
        ? `Price <= ${triggerPx}`
        : `Price >= ${triggerPx}`
      : isBuy
        ? `Price >= ${triggerPx}`
        : `Price <= ${triggerPx}`,
    isTrigger: true,
    triggerPx,
    isPositionTpsl: false,
    reduceOnly: true,
    orderType: isTp ? "Take Profit Market" : "Stop Market",
    tif: null,
    tpsl,
  };
}

function toQueuedChildFromWire(
  wire: PerpOrderWire,
  coin: string,
  szDecimals: number,
): QueuedPaperChildOrder | null {
  if (!("trigger" in wire.t)) return null;
  return {
    coin,
    assetIndex: wire.a,
    szDecimals,
    side: wire.b ? "B" : "A",
    limitPx: wire.p,
    triggerPx: wire.t.trigger.triggerPx,
    sz: wire.s,
    tpsl: wire.t.trigger.tpsl,
  };
}

function activateQueuedChildren(
  state: PaperAccountState,
  children: ReadonlyArray<QueuedPaperChildOrder>,
  nowMs: number,
): PaperAccountState {
  if (children.length === 0) return state;
  let nextOid = state.nextOid;
  const created: PaperOpenOrder[] = [];

  for (const child of children) {
    const isTp = child.tpsl === "tp";
    const isBuy = child.side === "B";
    created.push({
      coin: child.coin,
      assetIndex: child.assetIndex,
      szDecimals: child.szDecimals,
      side: child.side,
      limitPx: child.limitPx,
      sz: child.sz,
      oid: nextOid,
      timestamp: nowMs,
      origSz: child.sz,
      triggerCondition: isTp
        ? isBuy
          ? `Price <= ${child.triggerPx}`
          : `Price >= ${child.triggerPx}`
        : isBuy
          ? `Price >= ${child.triggerPx}`
          : `Price <= ${child.triggerPx}`,
      isTrigger: true,
      triggerPx: child.triggerPx,
      isPositionTpsl: false,
      reduceOnly: true,
      orderType: isTp ? "Take Profit Market" : "Stop Market",
      tif: null,
      tpsl: child.tpsl,
    });
    nextOid += 1;
  }

  return {
    ...state,
    openOrders: [...created, ...state.openOrders],
    nextOid,
  };
}

/**
 * Pure paper order execution matching Hyperliquid Market (IoC), Limit (GTC/ALO),
 * atomic `normalTpsl`, and 1-click Close payloads using `decimal.js`.
 */
export function executePaperOrder(params: {
  state: PaperAccountState;
  payload: PerpOrderSubmission;
  quote: PaperMarketQuote;
  contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
  nowMs?: number;
}):
  | { ok: true; nextState: PaperAccountState; analysis: OrderExecutionAnalysis }
  | { ok: false; error: string } {
  const nowMs = params.nowMs ?? Date.now();
  const entryWire = params.payload.orders[0];
  if (!entryWire || !("limit" in entryWire.t)) {
    return { ok: false, error: "Unsupported paper order payload." };
  }

  const tif = entryWire.t.limit.tif;
  const isBuy = entryWire.b;
  const limitPx = parsePositiveDecimal(entryWire.p);
  const markPx = parsePositiveDecimal(params.quote.markPx);
  if (limitPx === null || markPx === null) {
    return { ok: false, error: "Live market price unavailable for paper execution." };
  }

  const bestAsk = parsePositiveDecimal(params.quote.bestAskPx ?? "") ?? markPx;
  const bestBid = parsePositiveDecimal(params.quote.bestBidPx ?? "") ?? markPx;
  const crossingPx = isBuy ? bestAsk : bestBid;

  const childWires = params.payload.orders.slice(1);
  const hasNormalTpsl = params.payload.grouping === "normalTpsl" && childWires.length > 0;

  // Market (IoC): must fill immediately within clamped slippage bound `p`
  if (tif === "Ioc") {
    const withinSlippage = isBuy ? crossingPx.lte(limitPx) : crossingPx.gte(limitPx);
    if (!withinSlippage) {
      return {
        ok: false,
        error: `Paper IOC order rejected: live price ($${decimalToCanonicalString(crossingPx)}) exceeded slippage bound ($${entryWire.p}).`,
      };
    }

    const oid = params.state.nextOid;
    const fillResult = applyPaperFill({
      state: { ...params.state, nextOid: oid + 1 },
      quote: params.quote,
      isBuy,
      requestedSize: entryWire.s,
      fillPx: decimalToCanonicalString(crossingPx),
      reduceOnly: entryWire.r,
      isTaker: true,
      oid,
      nowMs,
      contextsByCoin: params.contextsByCoin,
    });
    if (!fillResult.ok) {
      return fillResult;
    }

    let finalState = fillResult.nextState;
    if (hasNormalTpsl && !fillResult.closedPosition) {
      let nextOid = finalState.nextOid;
      const triggerOrders: PaperOpenOrder[] = [];
      for (const cw of childWires) {
        const triggerOrder = buildTriggerOrderFromWire({
          wire: { ...cw, s: fillResult.filledSz },
          coin: params.quote.coin,
          szDecimals: params.quote.szDecimals,
          oid: nextOid,
          nowMs,
        });
        if (triggerOrder) {
          triggerOrders.push(triggerOrder);
          nextOid += 1;
        }
      }
      finalState = {
        ...finalState,
        openOrders: [...triggerOrders, ...finalState.openOrders],
        nextOid,
      };
    }

    const avgPx = decimalToCanonicalString(crossingPx);
    return {
      ok: true,
      nextState: finalState,
      analysis: {
        severity: "success",
        unprotectedPosition: false,
        entryFilledSize: fillResult.filledSz,
        entryAvgPx: avgPx,
        entryRestingOid: null,
        childErrors: [],
        summary: hasNormalTpsl
          ? `[PAPER] Filled ${fillResult.filledSz} ${params.quote.coin} @ $${avgPx} with active TP/SL.`
          : `[PAPER] Filled ${fillResult.filledSz} ${params.quote.coin} @ $${avgPx}.`,
      },
    };
  }

  // Limit (GTC or ALO): check whether limit crosses live BBO immediately
  const wouldCrossImmediately = isBuy ? limitPx.gte(bestAsk) : limitPx.lte(bestBid);

  if (tif === "Alo" && wouldCrossImmediately) {
    return {
      ok: false,
      error: "Post-Only (ALO) order rejected: limit price would immediately cross the orderbook.",
    };
  }

  if (wouldCrossImmediately) {
    const oid = params.state.nextOid;
    const fillResult = applyPaperFill({
      state: { ...params.state, nextOid: oid + 1 },
      quote: params.quote,
      isBuy,
      requestedSize: entryWire.s,
      fillPx: decimalToCanonicalString(crossingPx),
      reduceOnly: entryWire.r,
      isTaker: true,
      oid,
      nowMs,
      contextsByCoin: params.contextsByCoin,
    });
    if (!fillResult.ok) {
      return fillResult;
    }

    let finalState = fillResult.nextState;
    if (hasNormalTpsl && !fillResult.closedPosition) {
      const queued = childWires
        .map((cw) =>
          toQueuedChildFromWire(
            { ...cw, s: fillResult.filledSz },
            params.quote.coin,
            params.quote.szDecimals,
          ),
        )
        .filter((c): c is QueuedPaperChildOrder => c !== null);
      finalState = activateQueuedChildren(finalState, queued, nowMs);
    }

    const avgPx = decimalToCanonicalString(crossingPx);
    return {
      ok: true,
      nextState: finalState,
      analysis: {
        severity: "success",
        unprotectedPosition: false,
        entryFilledSize: fillResult.filledSz,
        entryAvgPx: avgPx,
        entryRestingOid: null,
        childErrors: [],
        summary: hasNormalTpsl
          ? `[PAPER] Limit crossed & filled ${fillResult.filledSz} ${params.quote.coin} @ $${avgPx} with TP/SL.`
          : `[PAPER] Limit crossed & filled ${fillResult.filledSz} ${params.quote.coin} @ $${avgPx}.`,
      },
    };
  }

  // Resting Limit order: check margin upfront for non-reduceOnly orders
  if (!entryWire.r) {
    const setting = getEffectiveLeverage(params.state, params.quote);
    const estRequiredMargin = new Decimal(entryWire.s).mul(limitPx).div(setting.leverage);
    const snapshot = derivePaperClearinghouseState(params.state, params.contextsByCoin, nowMs);
    if (estRequiredMargin.gt(new Decimal(snapshot.withdrawable))) {
      return {
        ok: false,
        error: `Insufficient paper margin for resting limit order (requires $${estRequiredMargin.toFixed(2)}, available $${snapshot.withdrawable}).`,
      };
    }
  } else {
    const existing = params.state.positions[params.quote.coin];
    const existingSzi = existing ? new Decimal(existing.szi) : new Decimal(0);
    const validReduce = (existingSzi.gt(0) && !isBuy) || (existingSzi.lt(0) && isBuy);
    if (!validReduce) {
      return {
        ok: false,
        error: "Reduce-Only limit rejected: no opposite open position to reduce.",
      };
    }
  }

  const oid = params.state.nextOid;
  const queuedChildren = hasNormalTpsl
    ? childWires
        .map((cw) => toQueuedChildFromWire(cw, params.quote.coin, params.quote.szDecimals))
        .filter((c): c is QueuedPaperChildOrder => c !== null)
    : undefined;

  const restingOrder: PaperOpenOrder = {
    coin: params.quote.coin,
    assetIndex: entryWire.a,
    szDecimals: params.quote.szDecimals,
    side: isBuy ? "B" : "A",
    limitPx: entryWire.p,
    sz: entryWire.s,
    oid,
    timestamp: nowMs,
    origSz: entryWire.s,
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0",
    isPositionTpsl: false,
    reduceOnly: entryWire.r,
    orderType: "Limit",
    tif,
    ...(queuedChildren && queuedChildren.length > 0 ? { pendingChildren: queuedChildren } : {}),
  };

  return {
    ok: true,
    nextState: {
      ...params.state,
      openOrders: [restingOrder, ...params.state.openOrders],
      nextOid: oid + 1,
    },
    analysis: {
      severity: "success",
      unprotectedPosition: false,
      entryFilledSize: null,
      entryAvgPx: null,
      entryRestingOid: oid,
      childErrors: [],
      summary: hasNormalTpsl
        ? `[PAPER] Limit resting #${String(oid)} @ $${entryWire.p} (${tif}) with TP/SL queued.`
        : `[PAPER] Limit resting #${String(oid)} @ $${entryWire.p} (${tif}).`,
    },
  };
}

/** Cancels a single resting or trigger order from paper state by order ID (`oid`). */
export function cancelPaperOrder(state: PaperAccountState, oid: number): PaperAccountState {
  const nextOrders = state.openOrders.filter((o) => o.oid !== oid);
  if (nextOrders.length === state.openOrders.length) {
    return state;
  }
  return {
    ...state,
    openOrders: nextOrders,
  };
}

/** Updates Cross/Isolated margin mode and leverage for a coin in paper state. */
export function updatePaperLeverage(
  state: PaperAccountState,
  params: {
    coin: string;
    isCross: boolean;
    leverage: number;
    onlyIsolated: boolean;
    maxLeverage: number;
  },
): PaperAccountState {
  const effectiveIsCross = params.onlyIsolated ? false : params.isCross;
  const effectiveLeverage = Math.min(
    Math.max(1, params.maxLeverage),
    Math.max(1, Math.floor(params.leverage)),
  );
  return {
    ...state,
    leverageByCoin: {
      ...state.leverageByCoin,
      [params.coin]: {
        isCross: effectiveIsCross,
        leverage: effectiveLeverage,
      },
    },
  };
}

/**
 * Evaluates live Mainnet market ticks against all open paper positions and resting/trigger
 * orders for a given coin (called outside React render loops via Zustand subscriber):
 *
 * 1. **Liquidations:** Isolated liquidations forfeit ONLY `pos.isolatedMarginUsd` (preserving
 *    remaining paper equity); Cross liquidations deduct realized loss from `availableCashUsd`.
 * 2. **TP/SL Triggers:** Execute reduce-only close when live `markPx` crosses `triggerPx`.
 * 3. **Resting Limit Fills:** Fill at `limitPx` (maker fee) when live price crosses `limitPx`,
 *    activating any linked `normalTpsl` trigger children.
 */
export function evaluateDemoMarketTick(params: {
  state: PaperAccountState;
  contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
  activeBook?: { coin: string; bestBidPx?: string; bestAskPx?: string };
  nowMs?: number;
}): { nextState: PaperAccountState; events: PaperEngineEvent[]; mutated: boolean } {
  const nowMs = params.nowMs ?? Date.now();
  let state = params.state;
  const events: PaperEngineEvent[] = [];
  let mutated = false;

  const markByCoin: Record<string, string> = {};
  for (const [coin, ctx] of Object.entries(params.contextsByCoin)) {
    markByCoin[coin] = ctx.markPx;
  }

  // 1. Check liquidations on open positions
  for (const pos of Object.values(state.positions)) {
    const mark = parsePositiveDecimal(markByCoin[pos.coin] ?? "");
    if (mark === null) continue;

    const liqPxStr = computePaperLiquidationPrice(pos, state, markByCoin);
    if (liqPxStr === null) continue;

    const liqPx = new Decimal(liqPxStr);
    const szi = new Decimal(pos.szi);
    const isLong = szi.gt(0);
    const liquidated = isLong ? mark.lte(liqPx) : mark.gte(liqPx);

    if (!liquidated) continue;

    const absSz = szi.abs();
    const entry = new Decimal(pos.entryPx);
    const nextPositions = { ...state.positions };
    delete nextPositions[pos.coin];

    // Isolated liquidation forfeits ONLY pos.isolatedMarginUsd; remaining availableCashUsd is untouched!
    let nextAvailableCash = new Decimal(state.availableCashUsd);
    let realizedLoss: Decimal;

    if (pos.marginMode === "isolated") {
      realizedLoss = new Decimal(pos.isolatedMarginUsd).neg();
    } else {
      const rawPnl = isLong ? liqPx.minus(entry).mul(absSz) : entry.minus(liqPx).mul(absSz);
      const liqFee = absSz.mul(liqPx).mul(TAKER_FEE_RATE);
      realizedLoss = rawPnl;
      nextAvailableCash = Decimal.max(0, nextAvailableCash.plus(rawPnl).minus(liqFee));
    }

    const tid = state.nextTid;
    const liqFill: ValidatedUserFill = {
      coin: pos.coin,
      px: liqPxStr,
      sz: decimalToCanonicalString(absSz),
      side: isLong ? "A" : "B",
      time: nowMs,
      startPosition: pos.szi,
      dir: isLong ? "Liquidated Long" : "Liquidated Short",
      closedPnl: realizedLoss.toFixed(4, Decimal.ROUND_HALF_UP),
      hash: makeSyntheticHash(tid),
      oid: 0,
      crossed: true,
      fee: "0.0000",
      tid,
      feeToken: "USDC",
    };

    state = {
      ...state,
      availableCashUsd: nextAvailableCash.toFixed(6, Decimal.ROUND_HALF_UP),
      positions: nextPositions,
      openOrders: state.openOrders.filter(
        (o) => !(o.coin === pos.coin && (o.reduceOnly || o.isTrigger)),
      ),
      fills: [liqFill, ...state.fills].slice(0, 100),
      nextTid: tid + 1,
    };
    mutated = true;
    events.push({
      severity: "danger",
      persistent: true,
      message:
        pos.marginMode === "isolated"
          ? `[PAPER] ${pos.coin}-PERP Isolated position liquidated @ $${liqPxStr} (forfeited $${new Decimal(pos.isolatedMarginUsd).toFixed(2)} isolated margin; remaining balance preserved).`
          : `[PAPER] ${pos.coin}-PERP Cross position liquidated @ $${liqPxStr}.`,
    });
  }

  // 2. Check trigger (TP/SL) and resting Limit orders
  const ordersSnapshot = [...state.openOrders];
  for (const order of ordersSnapshot) {
    // Re-check order still exists (e.g., not already cancelled when sibling trigger closed position)
    if (!state.openOrders.some((o) => o.oid === order.oid)) {
      continue;
    }

    const ctx = params.contextsByCoin[order.coin];
    const mark = parsePositiveDecimal(ctx?.markPx ?? "");
    if (mark === null) continue;

    const bookBid =
      params.activeBook?.coin === order.coin
        ? parsePositiveDecimal(params.activeBook.bestBidPx ?? "")
        : null;
    const bookAsk =
      params.activeBook?.coin === order.coin
        ? parsePositiveDecimal(params.activeBook.bestAskPx ?? "")
        : null;

    if (order.isTrigger) {
      const triggerPx = parsePositiveDecimal(order.triggerPx);
      const pos = state.positions[order.coin];
      if (triggerPx === null || !pos) continue;

      const szi = parseDecimal(pos.szi);
      if (szi === null || szi.isZero()) continue;

      const isLongPos = szi.gt(0);
      const isTp = order.tpsl === "tp" || order.orderType.toLowerCase().includes("take profit");

      const triggered = isLongPos
        ? isTp
          ? mark.gte(triggerPx)
          : mark.lte(triggerPx)
        : isTp
          ? mark.lte(triggerPx)
          : mark.gte(triggerPx);

      if (!triggered) continue;

      // Remove triggered order before applying fill
      const withoutTrigger = cancelPaperOrder(state, order.oid);
      const fillResult = applyPaperFill({
        state: withoutTrigger,
        quote: {
          coin: pos.coin,
          assetIndex: pos.assetIndex,
          szDecimals: pos.szDecimals,
          maxLeverage: pos.maxLeverage,
          onlyIsolated: pos.marginMode === "isolated",
        },
        isBuy: order.side === "B",
        requestedSize: order.sz,
        fillPx: decimalToCanonicalString(mark),
        reduceOnly: true,
        isTaker: true,
        oid: order.oid,
        nowMs,
        contextsByCoin: params.contextsByCoin,
        dirOverride: isTp ? "Take Profit" : "Stop Loss",
      });

      if (fillResult.ok) {
        state = fillResult.nextState;
        mutated = true;
        events.push({
          severity: isTp ? "success" : "warning",
          message: `[PAPER] ${isTp ? "Take Profit" : "Stop Loss"} triggered for ${order.coin}-PERP: closed ${fillResult.filledSz} @ $${decimalToCanonicalString(mark)}.`,
        });
      }
      continue;
    }

    // Resting Limit order fill check
    const limitPx = parsePositiveDecimal(order.limitPx);
    if (limitPx === null) continue;

    const isBuy = order.side === "B";
    const referenceForFill = isBuy ? (bookAsk ?? mark) : (bookBid ?? mark);
    const touched = isBuy ? referenceForFill.lte(limitPx) : referenceForFill.gte(limitPx);

    if (!touched) continue;

    const withoutLimit = cancelPaperOrder(state, order.oid);
    const existingPos = withoutLimit.positions[order.coin];
    const fillResult = applyPaperFill({
      state: withoutLimit,
      quote: {
        coin: order.coin,
        assetIndex: order.assetIndex,
        szDecimals: order.szDecimals,
        maxLeverage: existingPos?.maxLeverage ?? 20,
        onlyIsolated: existingPos?.marginMode === "isolated",
      },
      isBuy,
      requestedSize: order.sz,
      fillPx: order.limitPx,
      reduceOnly: order.reduceOnly,
      isTaker: false,
      oid: order.oid,
      nowMs,
      contextsByCoin: params.contextsByCoin,
    });

    if (fillResult.ok) {
      let next = fillResult.nextState;
      if (order.pendingChildren && order.pendingChildren.length > 0 && !fillResult.closedPosition) {
        next = activateQueuedChildren(
          next,
          order.pendingChildren.map((c) => ({ ...c, sz: fillResult.filledSz })),
          nowMs,
        );
      }
      state = next;
      mutated = true;
      events.push({
        severity: "success",
        message: `[PAPER] Limit order #${String(order.oid)} filled: ${isBuy ? "Buy" : "Sell"} ${fillResult.filledSz} ${order.coin} @ $${order.limitPx}.`,
      });
    }
  }

  return { nextState: state, events, mutated };
}
