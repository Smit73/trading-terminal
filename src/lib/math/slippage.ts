import Decimal from "decimal.js";
import {
  decimalToCanonicalString,
  formatPerpPrice,
  parseDecimal,
  parsePositiveDecimal,
} from "./precision";

/** Lower bound for editable Market (IoC) slippage in percent (`0.05%`). */
export const MIN_SLIPPAGE_PCT = "0.05";

/** Upper bound for editable Market (IoC) slippage in percent (`5%`) to prevent fat-finger sweeps. */
export const MAX_SLIPPAGE_PCT = "5";

/** Default Market (IoC) slippage in percent (`0.5%`). */
export const DEFAULT_SLIPPAGE_PCT = "0.5";

/** Threshold above which the Order Ticket displays an explicit high-slippage warning (`2%`). */
export const HIGH_SLIPPAGE_WARNING_PCT = "2";

/**
 * Protective limit bound past `triggerPx` for `isMarket: true` TP/SL orders (`8%`).
 * Ensures stop-market triggers cross price gaps rather than resting unfilled on the book.
 */
export const TP_SL_MARKET_PROTECTIVE_SLIPPAGE_PCT = "8";

/** Result of clamping user-supplied IoC slippage input. */
export interface ClampedSlippage {
  /** Validated slippage percentage in `[0.05, 5]`. */
  slippagePct: string;
  /** True when the raw input fell outside `[0.05, 5]` or was invalid and had to be clamped/defaulted. */
  wasClamped: boolean;
  /** True when `slippagePct > 2%`, requiring an explicit UI warning banner. */
  showHighSlippageWarning: boolean;
}

/**
 * Hard-clamps editable Market (IoC) slippage to `[0.05%, 5%]` and flags values above `2%`.
 * Falls back to `DEFAULT_SLIPPAGE_PCT` (`0.5%`) for empty or non-numeric input.
 */
export function clampSlippagePct(rawInput: string): ClampedSlippage {
  const min = new Decimal(MIN_SLIPPAGE_PCT);
  const max = new Decimal(MAX_SLIPPAGE_PCT);
  const warn = new Decimal(HIGH_SLIPPAGE_WARNING_PCT);

  const parsed = parseDecimal(rawInput);
  if (parsed === null) {
    return {
      slippagePct: DEFAULT_SLIPPAGE_PCT,
      wasClamped: true,
      showHighSlippageWarning: false,
    };
  }

  let clamped = parsed;
  let wasClamped = false;

  if (clamped.lt(min)) {
    clamped = min;
    wasClamped = true;
  } else if (clamped.gt(max)) {
    clamped = max;
    wasClamped = true;
  }

  return {
    slippagePct: decimalToCanonicalString(clamped.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)),
    wasClamped,
    showHighSlippageWarning: clamped.gt(warn),
  };
}

/**
 * Computes the worst-acceptable tick-aligned limit price for a Hyperliquid Market (IoC) order.
 *
 * - Buy (`isBuy: true`): `referencePrice * (1 + slippagePct / 100)`, rounded **UP** to valid tick.
 * - Sell (`isBuy: false`): `referencePrice * (1 - slippagePct / 100)`, rounded **DOWN** to valid tick.
 */
export function computeIocLimitPrice(
  referencePrice: string,
  isBuy: boolean,
  rawSlippagePct: string,
  szDecimals: number,
): string {
  const ref = parsePositiveDecimal(referencePrice);
  if (ref === null) {
    throw new Error("Reference price must be a finite positive decimal");
  }

  const { slippagePct } = clampSlippagePct(rawSlippagePct);
  const fraction = new Decimal(slippagePct).div(100);
  const multiplier = isBuy ? new Decimal(1).plus(fraction) : new Decimal(1).minus(fraction);
  const bound = ref.mul(multiplier);

  return formatPerpPrice(bound, szDecimals, isBuy ? "up" : "down");
}

/**
 * Computes the worst-acceptable execution limit price `p` past `triggerPx` for `isMarket: true`
 * TP/SL trigger orders so stops fill reliably across price gaps.
 *
 * - Closing a Short (`isClosingBuy: true`): `triggerPx * (1 + protectivePct / 100)` rounded **UP**.
 * - Closing a Long (`isClosingBuy: false`): `triggerPx * (1 - protectivePct / 100)` rounded **DOWN**.
 */
export function computeTriggerMarketLimitPrice(
  triggerPx: string,
  isClosingBuy: boolean,
  szDecimals: number,
  protectiveSlippagePct: string = TP_SL_MARKET_PROTECTIVE_SLIPPAGE_PCT,
): string {
  const trigger = parsePositiveDecimal(triggerPx);
  const pct = parsePositiveDecimal(protectiveSlippagePct);
  if (trigger === null || pct === null || pct.gte(50)) {
    throw new Error("Invalid trigger price or protective slippage bound");
  }

  const fraction = pct.div(100);
  const multiplier = isClosingBuy ? new Decimal(1).plus(fraction) : new Decimal(1).minus(fraction);
  const rawLimit = trigger.mul(multiplier);

  return formatPerpPrice(rawLimit, szDecimals, isClosingBuy ? "up" : "down");
}
