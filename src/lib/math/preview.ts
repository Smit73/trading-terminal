import Decimal from "decimal.js";
import { decimalToCanonicalString, parseDecimal, parsePositiveDecimal } from "./precision";

/** Hyperliquid default base tier taker fee in bps (`4.5 bps` = `0.045%`). */
export const DEFAULT_TAKER_FEE_BPS = "4.5";

/** Hyperliquid default base tier maker fee in bps (`1.5 bps` = `0.015%`). */
export const DEFAULT_MAKER_FEE_BPS = "1.5";

/** Quick-size percentage presets in the Order Ticket. */
export type QuickSizePercent = 10 | 25 | 50 | 100;

/** Estimated execution fee breakdown in USD and percent. */
export interface FeeEstimate {
  exchangeFeeUsd: string;
  builderFeeUsd: string;
  totalFeeUsd: string;
  effectiveRatePct: string;
}

/**
 * Calculates USD notional for quick percentage buttons (`10%`, `25%`, `50%`, `100%`) from
 * available margin and selected leverage, rounding **DOWN** to 2 decimals.
 *
 * Applies a small `0.5%` safety cushion at `100%` so taker + builder fees do not push an
 * opening order marginally over available collateral.
 */
export function computeMarginPercentageUsdSize(
  availableMarginUsd: string,
  leverage: number,
  percent: QuickSizePercent,
): string {
  const margin = parsePositiveDecimal(availableMarginUsd);
  if (margin === null || !Number.isFinite(leverage) || leverage < 1) {
    return "0";
  }
  const buyingPower = margin.mul(leverage);
  const effectivePct = percent === 100 ? new Decimal("99.5") : new Decimal(percent);
  const rawNotional = buyingPower.mul(effectivePct).div(100);
  return rawNotional.toFixed(2, Decimal.ROUND_DOWN);
}

/**
 * Estimates exchange + builder fee USD cost for an order preview.
 * `builderFeeTenthsBps` is in Hyperliquid tenths of a basis point (`10` = 1 bps = `0.01%`),
 * or `null` when builder fees are disabled or not yet approved.
 */
export function estimateOrderFees(
  notionalUsd: string,
  options: {
    isTaker: boolean;
    builderFeeTenthsBps: number | null;
  },
): FeeEstimate {
  const notional = parsePositiveDecimal(notionalUsd);
  if (notional === null) {
    return {
      exchangeFeeUsd: "0.00",
      builderFeeUsd: "0.00",
      totalFeeUsd: "0.00",
      effectiveRatePct: "0",
    };
  }

  // 1 bps = 0.0001; 1 tenth of a bps = 0.00001
  const exchangeBps = new Decimal(options.isTaker ? DEFAULT_TAKER_FEE_BPS : DEFAULT_MAKER_FEE_BPS);
  const exchangeRate = exchangeBps.div(10_000);

  const builderTenths =
    options.builderFeeTenthsBps !== null && options.builderFeeTenthsBps > 0
      ? new Decimal(options.builderFeeTenthsBps)
      : new Decimal(0);
  const builderRate = builderTenths.div(100_000);

  const exchangeFee = notional.mul(exchangeRate);
  const builderFee = notional.mul(builderRate);
  const totalFee = exchangeFee.plus(builderFee);
  const effectiveRatePct = exchangeRate.plus(builderRate).mul(100);

  return {
    exchangeFeeUsd: exchangeFee.toFixed(4, Decimal.ROUND_UP),
    builderFeeUsd: builderFee.toFixed(4, Decimal.ROUND_UP),
    totalFeeUsd: totalFee.toFixed(4, Decimal.ROUND_UP),
    effectiveRatePct: decimalToCanonicalString(
      effectiveRatePct.toDecimalPlaces(4, Decimal.ROUND_HALF_UP),
    ),
  };
}

/**
 * Estimates perpetual liquidation price using Hyperliquid's standard maintenance margin model
 * (`MMR = 1 / (2 * maxLeverage)`).
 *
 * Returns `null` when inputs are invalid or when estimated liquidation price falls to `<= 0`
 * (e.g., heavily over-collateralized cross long).
 */
export function estimateLiquidationPrice(params: {
  entryPrice: string;
  isLong: boolean;
  leverage: number;
  maxLeverage: number;
  isCross: boolean;
  availableCrossMarginUsd?: string;
  notionalUsd?: string;
}): string | null {
  const entry = parsePositiveDecimal(params.entryPrice);
  if (
    entry === null ||
    !Number.isFinite(params.leverage) ||
    params.leverage < 1 ||
    !Number.isFinite(params.maxLeverage) ||
    params.maxLeverage < 1
  ) {
    return null;
  }

  const mmr = new Decimal(1).div(new Decimal(2).mul(params.maxLeverage));
  const initialMarginRate = new Decimal(1).div(params.leverage);

  let effectiveMarginRate = initialMarginRate;
  if (params.isCross && params.availableCrossMarginUsd && params.notionalUsd) {
    const avail = parsePositiveDecimal(params.availableCrossMarginUsd);
    const notional = parsePositiveDecimal(params.notionalUsd);
    if (avail !== null && notional !== null) {
      const crossRate = avail.div(notional);
      if (crossRate.gt(effectiveMarginRate)) {
        effectiveMarginRate = crossRate;
      }
    }
  }

  const buffer = effectiveMarginRate.minus(mmr);
  if (buffer.lte(0)) {
    return entry.toFixed(2, Decimal.ROUND_HALF_UP);
  }

  // Long: entry * (1 - buffer) / (1 - mmr); Short: entry * (1 + buffer) / (1 + mmr)
  const liq = params.isLong
    ? entry.mul(new Decimal(1).minus(buffer)).div(new Decimal(1).minus(mmr))
    : entry.mul(new Decimal(1).plus(buffer)).div(new Decimal(1).plus(mmr));

  if (liq.lte(0)) {
    return null;
  }

  return decimalToCanonicalString(liq.toSignificantDigits(5, Decimal.ROUND_HALF_UP));
}

/**
 * Computes Return on Equity (PnL %) from unrealized PnL and margin used without JS floats.
 */
export function computeUnrealizedPnlPct(unrealizedPnl: string, marginUsed: string): string {
  const pnl = parseDecimal(unrealizedPnl);
  const margin = parsePositiveDecimal(marginUsed);
  if (pnl === null || margin === null) {
    return "0.00";
  }
  return pnl.div(margin).mul(100).toFixed(2, Decimal.ROUND_HALF_UP);
}
