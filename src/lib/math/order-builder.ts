import {
  baseToUsdNotional,
  formatPerpPrice,
  formatPerpSize,
  parseDecimal,
  parsePositiveDecimal,
  validateMinNotional,
} from "./precision";
import {
  computeIocLimitPrice,
  computeTriggerMarketLimitPrice,
  TP_SL_MARKET_PROTECTIVE_SLIPPAGE_PCT,
} from "./slippage";

/** Hyperliquid builder parameter attached to signed order actions when approved. */
export interface BuilderFeeParam {
  /** Builder EVM address. */
  b: `0x${string}`;
  /** Fee in tenths of a basis point (`1..100` for perps). */
  f: number;
}

/** Single Hyperliquid order wire object matching `@nktkas/hyperliquid` `OrderParameters["orders"][number]`. */
export interface PerpOrderWire {
  /** Original `meta.universe` asset index (NEVER derived from a filtered UI array). */
  a: number;
  /** `true` for Buy/Long, `false` for Sell/Short. */
  b: boolean;
  /** Tick-valid canonical limit price string (no trailing zeros). */
  p: string;
  /** `szDecimals`-floored canonical base size string. */
  s: string;
  /** Reduce-only flag (`true` hardcoded on all TP/SL and Position Close orders). */
  r: boolean;
  /** Order type (limit TIF or trigger TP/SL). */
  t:
    | { limit: { tif: "Gtc" | "Ioc" | "Alo" } }
    | { trigger: { isMarket: boolean; triggerPx: string; tpsl: "tp" | "sl" } };
}

/** Complete order action payload ready for `ExchangeClient.order(...)`. */
export interface PerpOrderSubmission {
  orders: PerpOrderWire[];
  grouping: "na" | "normalTpsl";
  builder?: BuilderFeeParam;
}

/** Inputs required to construct and validate a perpetual entry or reduce-only order. */
export interface BuildPerpOrderInput {
  assetIndex: number;
  szDecimals: number;
  isLong: boolean;
  orderType: "market" | "limit";
  /** Base size string (will be rounded DOWN to `szDecimals`). */
  baseSize: string;
  /** Required for limit orders; ignored for market orders. */
  limitPrice?: string;
  /** Current mark or best-book reference price (required for Market orders and TP/SL direction validation). */
  referencePrice: string;
  /** Editable Market IoC slippage percentage (clamped to `[0.05%, 5%]`). */
  slippagePct: string;
  reduceOnly: boolean;
  postOnly: boolean;
  takeProfitPx?: string;
  stopLossPx?: string;
  /** Already-gated builder fee parameter; omit when unapproved, disabled, or self-builder. */
  builder?: BuilderFeeParam;
}

/** Result of building a validated perpetual order payload. */
export type BuildPerpOrderResult =
  | {
      ok: true;
      payload: PerpOrderSubmission;
      normalizedSize: string;
      normalizedEntryPrice: string;
      notionalUsd: string;
      expectedChildCount: number;
    }
  | {
      ok: false;
      error: string;
    };

/** Result of building a 1-click reduce-only Position Close order. */
export type BuildClosePositionResult =
  | {
      ok: true;
      payload: PerpOrderSubmission;
      closeSideIsBuy: boolean;
      closeSize: string;
      limitPrice: string;
    }
  | {
      ok: false;
      error: string;
    };

/** Asset margin mode & leverage enforcement result on market switch or ticket updates. */
export interface EnforcedAssetConstraints {
  leverage: number;
  marginMode: "cross" | "isolated";
  isolatedForced: boolean;
  leverageClamped: boolean;
}

/** Result of analyzing per-order statuses returned from Hyperliquid after submission. */
export interface OrderExecutionAnalysis {
  severity: "success" | "warning" | "danger";
  /** True when an entry filled (partially or fully) in a `normalTpsl` bracket without active TP/SL protection. */
  unprotectedPosition: boolean;
  entryFilledSize: string | null;
  entryAvgPx: string | null;
  entryRestingOid: number | null;
  childErrors: string[];
  summary: string;
}

/**
 * Dynamically enforces an asset's `onlyIsolated` flag and `maxLeverage` cap whenever
 * switching coins or adjusting ticket leverage.
 */
export function clampAssetConstraints(input: {
  requestedLeverage: number;
  requestedMarginMode: "cross" | "isolated";
  maxLeverage: number;
  onlyIsolated: boolean;
}): EnforcedAssetConstraints {
  const safeMax = Math.max(1, Math.floor(input.maxLeverage));
  const rawLev = Number.isFinite(input.requestedLeverage) ? Math.floor(input.requestedLeverage) : 1;
  const clampedLev = Math.min(safeMax, Math.max(1, rawLev));
  const isolatedForced = input.onlyIsolated && input.requestedMarginMode === "cross";

  return {
    leverage: clampedLev,
    marginMode: input.onlyIsolated ? "isolated" : input.requestedMarginMode,
    isolatedForced,
    leverageClamped: clampedLev !== rawLev,
  };
}

/**
 * Validates TP and SL trigger price directions relative to side and reference/entry price
 * before signing so inverted triggers cannot be submitted.
 */
export function validateTpSlPrices(params: {
  isLong: boolean;
  referencePrice: string;
  takeProfitPx?: string;
  stopLossPx?: string;
}): { valid: boolean; error?: string } {
  const ref = parsePositiveDecimal(params.referencePrice);
  if (ref === null) {
    return { valid: false, error: "Valid reference price is required to validate TP/SL." };
  }

  const tpRaw = params.takeProfitPx?.trim() ?? "";
  const slRaw = params.stopLossPx?.trim() ?? "";

  if (tpRaw.length > 0) {
    const tp = parsePositiveDecimal(tpRaw);
    if (tp === null) {
      return { valid: false, error: "Take Profit price must be a positive number." };
    }
    if (params.isLong && tp.lte(ref)) {
      return {
        valid: false,
        error: "For a Long position, Take Profit must be strictly above the entry/mark price.",
      };
    }
    if (!params.isLong && tp.gte(ref)) {
      return {
        valid: false,
        error: "For a Short position, Take Profit must be strictly below the entry/mark price.",
      };
    }
  }

  if (slRaw.length > 0) {
    const sl = parsePositiveDecimal(slRaw);
    if (sl === null) {
      return { valid: false, error: "Stop Loss price must be a positive number." };
    }
    if (params.isLong && sl.gte(ref)) {
      return {
        valid: false,
        error: "For a Long position, Stop Loss must be strictly below the entry/mark price.",
      };
    }
    if (!params.isLong && sl.lte(ref)) {
      return {
        valid: false,
        error: "For a Short position, Stop Loss must be strictly above the entry/mark price.",
      };
    }
  }

  return { valid: true };
}

/**
 * Pure builder for Hyperliquid perpetual orders (Market IoC, Limit GTC/ALO, and atomic
 * `normalTpsl` brackets) enforcing every precision, notional, slippage, and safety invariant.
 */
export function buildPerpOrderPayload(input: BuildPerpOrderInput): BuildPerpOrderResult {
  if (!Number.isInteger(input.assetIndex) || input.assetIndex < 0) {
    return { ok: false, error: "Invalid asset index." };
  }

  const normalizedSize = formatPerpSize(input.baseSize, input.szDecimals);
  if (normalizedSize === "0") {
    return { ok: false, error: "Order size rounds down to 0 at this asset's size precision." };
  }

  let normalizedEntryPrice: string;
  let validationReferencePrice: string;
  let tif: "Gtc" | "Ioc" | "Alo";

  if (input.orderType === "market") {
    if (input.postOnly) {
      return { ok: false, error: "Post-Only (ALO) is only available for Limit orders." };
    }
    const ref = parsePositiveDecimal(input.referencePrice);
    if (ref === null) {
      return { ok: false, error: "Live market price unavailable; cannot price Market order." };
    }
    normalizedEntryPrice = computeIocLimitPrice(
      input.referencePrice,
      input.isLong,
      input.slippagePct,
      input.szDecimals,
    );
    validationReferencePrice = input.referencePrice;
    tif = "Ioc";
  } else {
    const limitRaw = input.limitPrice?.trim() ?? "";
    const parsedLimit = parsePositiveDecimal(limitRaw);
    if (parsedLimit === null) {
      return { ok: false, error: "Enter a valid positive Limit price." };
    }
    normalizedEntryPrice = formatPerpPrice(parsedLimit, input.szDecimals, "nearest");
    validationReferencePrice = normalizedEntryPrice;
    tif = input.postOnly ? "Alo" : "Gtc";
  }

  const notionalCheck = validateMinNotional(
    normalizedSize,
    validationReferencePrice,
    input.reduceOnly,
  );
  if (!notionalCheck.valid) {
    return { ok: false, error: notionalCheck.reason ?? "Order notional is below $10 minimum." };
  }

  const tpRaw = input.takeProfitPx?.trim() ?? "";
  const slRaw = input.stopLossPx?.trim() ?? "";
  const hasTpSl = tpRaw.length > 0 || slRaw.length > 0;

  if (hasTpSl && input.reduceOnly) {
    return {
      ok: false,
      error: "TP/SL bracket orders cannot be combined with a Reduce-Only entry.",
    };
  }

  const orders: PerpOrderWire[] = [
    {
      a: input.assetIndex,
      b: input.isLong,
      p: normalizedEntryPrice,
      s: normalizedSize,
      r: input.reduceOnly,
      t: { limit: { tif } },
    },
  ];

  let expectedChildCount = 0;

  if (hasTpSl) {
    const tpslValidation = validateTpSlPrices({
      isLong: input.isLong,
      referencePrice: validationReferencePrice,
      takeProfitPx: tpRaw,
      stopLossPx: slRaw,
    });
    if (!tpslValidation.valid) {
      return { ok: false, error: tpslValidation.error ?? "Invalid TP/SL prices." };
    }

    const closeSideIsBuy = !input.isLong;

    if (tpRaw.length > 0) {
      const triggerPx = formatPerpPrice(tpRaw, input.szDecimals, "nearest");
      const worstLimitPx = computeTriggerMarketLimitPrice(
        triggerPx,
        closeSideIsBuy,
        input.szDecimals,
        TP_SL_MARKET_PROTECTIVE_SLIPPAGE_PCT,
      );
      orders.push({
        a: input.assetIndex,
        b: closeSideIsBuy,
        p: worstLimitPx,
        s: normalizedSize,
        r: true, // Hardcoded reduceOnly on all TP/SL legs
        t: {
          trigger: {
            isMarket: true,
            triggerPx,
            tpsl: "tp",
          },
        },
      });
      expectedChildCount += 1;
    }

    if (slRaw.length > 0) {
      const triggerPx = formatPerpPrice(slRaw, input.szDecimals, "nearest");
      const worstLimitPx = computeTriggerMarketLimitPrice(
        triggerPx,
        closeSideIsBuy,
        input.szDecimals,
        TP_SL_MARKET_PROTECTIVE_SLIPPAGE_PCT,
      );
      orders.push({
        a: input.assetIndex,
        b: closeSideIsBuy,
        p: worstLimitPx,
        s: normalizedSize,
        r: true, // Hardcoded reduceOnly on all TP/SL legs
        t: {
          trigger: {
            isMarket: true,
            triggerPx,
            tpsl: "sl",
          },
        },
      });
      expectedChildCount += 1;
    }
  }

  const payload: PerpOrderSubmission = {
    orders,
    grouping: expectedChildCount > 0 ? "normalTpsl" : "na",
    ...(input.builder ? { builder: input.builder } : {}),
  };

  return {
    ok: true,
    payload,
    normalizedSize,
    normalizedEntryPrice,
    notionalUsd: baseToUsdNotional(normalizedSize, validationReferencePrice),
    expectedChildCount,
  };
}

/**
 * Pure builder for 1-click Position Close orders.
 *
 * Security & exit invariants:
 * - Hardcodes `r: true` (`reduceOnly: true`).
 * - Never attaches a builder fee so exits cannot be blocked by builder approval state.
 * - Uses Market IoC with protective slippage (default `2%`, clamped `0.05%`–`5%`).
 * - Exempt from the $10 minimum notional floor so sub-$10 residual positions can always close.
 */
export function buildClosePositionPayload(params: {
  assetIndex: number;
  signedPositionSize: string;
  markPrice: string;
  szDecimals: number;
  slippagePct?: string;
}): BuildClosePositionResult {
  if (!Number.isInteger(params.assetIndex) || params.assetIndex < 0) {
    return { ok: false, error: "Invalid asset index for position close." };
  }

  const szi = parseDecimal(params.signedPositionSize);
  if (szi === null || szi.isZero()) {
    return { ok: false, error: "No open position size to close." };
  }

  const closeSideIsBuy = szi.isNegative();
  const absSize = formatPerpSize(szi.abs(), params.szDecimals);
  if (absSize === "0") {
    return { ok: false, error: "Position size rounds to 0." };
  }

  const mark = parsePositiveDecimal(params.markPrice);
  if (mark === null) {
    return { ok: false, error: "Live mark price unavailable for position close." };
  }

  const limitPrice = computeIocLimitPrice(
    params.markPrice,
    closeSideIsBuy,
    params.slippagePct ?? "2",
    params.szDecimals,
  );

  return {
    ok: true,
    closeSideIsBuy,
    closeSize: absSize,
    limitPrice,
    payload: {
      orders: [
        {
          a: params.assetIndex,
          b: closeSideIsBuy,
          p: limitPrice,
          s: absSize,
          r: true, // Hardcoded reduceOnly on all 1-click Position Close actions
          t: { limit: { tif: "Ioc" } },
        },
      ],
      grouping: "na",
    },
  };
}

function extractFilled(status: unknown): { totalSz: string; avgPx: string; oid: number } | null {
  if (typeof status !== "object" || status === null || !("filled" in status)) {
    return null;
  }
  const filled = (status as { filled: unknown }).filled;
  if (
    typeof filled === "object" &&
    filled !== null &&
    "totalSz" in filled &&
    "avgPx" in filled &&
    "oid" in filled &&
    typeof (filled as { totalSz: unknown }).totalSz === "string" &&
    typeof (filled as { avgPx: unknown }).avgPx === "string" &&
    typeof (filled as { oid: unknown }).oid === "number"
  ) {
    return {
      totalSz: (filled as { totalSz: string }).totalSz,
      avgPx: (filled as { avgPx: string }).avgPx,
      oid: (filled as { oid: number }).oid,
    };
  }
  return null;
}

function extractResting(status: unknown): { oid: number } | null {
  if (typeof status !== "object" || status === null || !("resting" in status)) {
    return null;
  }
  const resting = (status as { resting: unknown }).resting;
  if (
    typeof resting === "object" &&
    resting !== null &&
    "oid" in resting &&
    typeof (resting as { oid: unknown }).oid === "number"
  ) {
    return { oid: (resting as { oid: number }).oid };
  }
  return null;
}

function extractError(status: unknown): string | null {
  if (typeof status !== "object" || status === null || !("error" in status)) {
    return null;
  }
  const err = (status as { error: unknown }).error;
  return typeof err === "string" ? err : null;
}

/**
 * Inspects raw per-order statuses from Hyperliquid (both on resolved responses AND inside
 * `ApiRequestError.response` payloads) to detect partial/full `normalTpsl` IOC entries
 * whose TP/SL legs failed or did not activate—immediately alerting the trader.
 */
export function analyzeOrderExecutionStatuses(params: {
  requestedEntrySize: string;
  isNormalTpsl: boolean;
  isIocEntry: boolean;
  expectedChildCount: number;
  statuses: ReadonlyArray<unknown>;
}): OrderExecutionAnalysis {
  const entryStatus = params.statuses[0];
  const entryFilled = extractFilled(entryStatus);
  const entryResting = extractResting(entryStatus);
  const entryError = extractError(entryStatus);

  const childStatuses = params.statuses.slice(1);
  const childErrors: string[] = [];
  let activeChildren = 0;

  for (const child of childStatuses) {
    const err = extractError(child);
    if (err !== null) {
      childErrors.push(err);
      continue;
    }
    if (
      extractResting(child) !== null ||
      extractFilled(child) !== null ||
      child === "waitingForTrigger" ||
      child === "waitingForFill"
    ) {
      activeChildren += 1;
    } else {
      childErrors.push("Unknown TP/SL leg status returned by exchange.");
    }
  }

  if (entryError !== null) {
    return {
      severity: "danger",
      unprotectedPosition: false,
      entryFilledSize: null,
      entryAvgPx: null,
      entryRestingOid: null,
      childErrors,
      summary: `Order rejected: ${entryError}`,
    };
  }

  const missingChildren = params.isNormalTpsl && activeChildren < params.expectedChildCount;

  if (entryFilled !== null) {
    const requestedDec = parsePositiveDecimal(params.requestedEntrySize);
    const filledDec = parsePositiveDecimal(entryFilled.totalSz);
    const isPartialFill = requestedDec !== null && filledDec !== null && filledDec.lt(requestedDec);

    // Critical safety check: entry filled (partially or fully), yet TP/SL legs errored/missing
    // OR an IOC normalTpsl partially filled where child trigger orders may not match/activate.
    if (
      params.isNormalTpsl &&
      (childErrors.length > 0 || missingChildren || (params.isIocEntry && isPartialFill))
    ) {
      const reason =
        childErrors.length > 0
          ? childErrors.join("; ")
          : isPartialFill
            ? `IOC entry partially filled (${entryFilled.totalSz} / ${params.requestedEntrySize}); TP/SL protection may not have attached.`
            : "Expected TP/SL trigger orders were not confirmed.";

      return {
        severity: "danger",
        unprotectedPosition: true,
        entryFilledSize: entryFilled.totalSz,
        entryAvgPx: entryFilled.avgPx,
        entryRestingOid: null,
        childErrors,
        summary: `WARNING — UNPROTECTED POSITION: Filled ${entryFilled.totalSz} @ ${entryFilled.avgPx}, but TP/SL protection is missing or incomplete (${reason}). Place manual TP/SL or close immediately.`,
      };
    }

    const fillLabel = isPartialFill
      ? `Partially filled ${entryFilled.totalSz} / ${params.requestedEntrySize} @ ${entryFilled.avgPx}`
      : `Filled ${entryFilled.totalSz} @ ${entryFilled.avgPx}`;

    return {
      severity: isPartialFill ? "warning" : "success",
      unprotectedPosition: false,
      entryFilledSize: entryFilled.totalSz,
      entryAvgPx: entryFilled.avgPx,
      entryRestingOid: null,
      childErrors: [],
      summary: params.isNormalTpsl ? `${fillLabel} with active TP/SL.` : fillLabel,
    };
  }

  if (entryResting !== null) {
    if (params.isNormalTpsl && (childErrors.length > 0 || missingChildren)) {
      return {
        severity: "warning",
        unprotectedPosition: false,
        entryFilledSize: null,
        entryAvgPx: null,
        entryRestingOid: entryResting.oid,
        childErrors,
        summary: `Limit order resting (#${String(entryResting.oid)}), but TP/SL attachment failed: ${childErrors.join("; ") || "missing trigger leg"}.`,
      };
    }

    return {
      severity: "success",
      unprotectedPosition: false,
      entryFilledSize: null,
      entryAvgPx: null,
      entryRestingOid: entryResting.oid,
      childErrors: [],
      summary: params.isNormalTpsl
        ? `Limit order resting (#${String(entryResting.oid)}) with TP/SL attached.`
        : `Limit order resting (#${String(entryResting.oid)}).`,
    };
  }

  return {
    severity: "warning",
    unprotectedPosition: false,
    entryFilledSize: null,
    entryAvgPx: null,
    entryRestingOid: null,
    childErrors,
    summary: "Order submitted; verify Open Orders and Positions.",
  };
}
