import Decimal from "decimal.js";

/** Hyperliquid perpetual contracts permit at most `6 - szDecimals` price decimal places. */
export const PERP_MAX_PRICE_DECIMALS = 6;

/** Hyperliquid enforces at most 5 significant figures for non-integer prices. */
export const MAX_PRICE_SIG_FIGS = 5;

/** Minimum USD notional required by Hyperliquid for non-reduce-only perpetual orders. */
export const MIN_ORDER_NOTIONAL_USD = "10";

/** Rounding direction for price tick normalization. */
export type PriceRoundingMode = "nearest" | "up" | "down";

/** Result of checking an order's USD notional against Hyperliquid's $10 floor. */
export interface MinNotionalCheck {
  valid: boolean;
  notionalUsd: string;
  reason?: string;
}

function toDecimalRounding(mode: PriceRoundingMode): Decimal.Rounding {
  switch (mode) {
    case "up":
      return Decimal.ROUND_UP;
    case "down":
      return Decimal.ROUND_DOWN;
    case "nearest":
      return Decimal.ROUND_HALF_UP;
  }
}

/**
 * Safely parses an untrusted string into a finite `Decimal` without using native JS floats.
 * Returns `null` for blank strings, malformed text, `NaN`, or `Infinity`.
 */
export function parseDecimal(raw: string | Decimal): Decimal | null {
  if (raw instanceof Decimal) {
    return raw.isFinite() ? raw : null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new Decimal(trimmed);
    return parsed.isFinite() ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Safely parses a strictly positive (`> 0`) finite `Decimal`.
 * Returns `null` when input is non-positive, empty, or malformed.
 */
export function parsePositiveDecimal(raw: string | Decimal): Decimal | null {
  const parsed = parseDecimal(raw);
  if (parsed === null || parsed.lte(0)) {
    return null;
  }
  return parsed;
}

/**
 * Converts a finite `Decimal` into a canonical non-scientific string with no trailing
 * fractional zeros or trailing decimal point.
 *
 * Hyperliquid rejects signed EIP-712 order payloads containing trailing zeros (e.g. `"100.50"`)
 * or scientific notation (e.g. `"1e-5"`).
 */
export function decimalToCanonicalString(value: Decimal): string {
  if (!value.isFinite()) {
    throw new Error("Cannot format non-finite Decimal value");
  }
  if (value.isZero()) {
    return "0";
  }
  const fixed = value.toFixed();
  if (!fixed.includes(".")) {
    return fixed;
  }
  const stripped = fixed.replace(/\.?0+$/, "");
  return stripped === "-0" || stripped.length === 0 ? "0" : stripped;
}

/**
 * Formats a perpetual contract price to satisfy ALL Hyperliquid tick-size constraints:
 * 1. Maximum `6 - szDecimals` decimal places.
 * 2. Maximum 5 significant figures, **except** whole integers are always permitted regardless
 *    of significant figure count (e.g., `123456` is valid while `12345.6` is invalid).
 * 3. Canonical decimal string with zero trailing fractional zeros and no scientific notation.
 *
 * @param price Raw price string or `Decimal` (must be strictly `> 0`).
 * @param szDecimals Asset's `szDecimals` from Hyperliquid `meta.universe` (`0..6`).
 * @param roundingMode Rounding direction (`"nearest"` default; `"up"` for aggressive buys, `"down"` for aggressive sells).
 * @returns Exchange-safe canonical price string.
 * @throws {Error} When `price <= 0`, `szDecimals` is out of range, or rounding underflows to zero.
 */
export function formatPerpPrice(
  price: string | Decimal,
  szDecimals: number,
  roundingMode: PriceRoundingMode = "nearest",
): string {
  if (!Number.isInteger(szDecimals) || szDecimals < 0 || szDecimals > PERP_MAX_PRICE_DECIMALS) {
    throw new Error(
      `Invalid szDecimals (${String(szDecimals)}); expected integer between 0 and ${String(PERP_MAX_PRICE_DECIMALS)}`,
    );
  }

  const parsed = parsePositiveDecimal(price);
  if (parsed === null) {
    throw new Error("Price must be a finite positive decimal");
  }

  const rm = toDecimalRounding(roundingMode);
  const maxDecimals = Math.max(0, PERP_MAX_PRICE_DECIMALS - szDecimals);

  // Integer prices are always accepted by Hyperliquid regardless of significant figure count.
  if (parsed.isInteger()) {
    return decimalToCanonicalString(parsed);
  }

  // Exponent `e` is floor(log10(parsed)):
  // - e >= 4 (i.e. >= 10,000): at least 5 integer digits, so any fractional digit would exceed 5 sig figs.
  // - e < 4: allowed fractional digits for 5 sig figs is (5 - 1 - e) = (4 - e).
  const sigFigMaxDecimals = Math.max(0, MAX_PRICE_SIG_FIGS - 1 - parsed.e);
  const allowedDecimals = Math.min(maxDecimals, sigFigMaxDecimals);

  let rounded = parsed.toDecimalPlaces(allowedDecimals, rm);

  // Guard against boundary rollover (e.g. 9999.96 rounding to 10000 -> integer, valid;
  // or 0.0999996 rolling up an order of magnitude) by re-checking sig-fig cap if non-integer.
  if (!rounded.isInteger()) {
    const postRolloverSigDecimals = Math.max(0, MAX_PRICE_SIG_FIGS - 1 - rounded.e);
    const postAllowed = Math.min(maxDecimals, postRolloverSigDecimals);
    if (postAllowed < allowedDecimals) {
      rounded = rounded.toDecimalPlaces(postAllowed, rm);
    }
  }

  if (rounded.lte(0)) {
    throw new Error("Formatted price underflowed to zero; increase price or adjust rounding mode");
  }

  return decimalToCanonicalString(rounded);
}

/**
 * Validates whether a canonical price string already obeys Hyperliquid's perps tick rules
 * (strictly positive, no trailing fractional zeros, integer OR `<= 5` sig figs and `<= 6 - szDecimals` decimals).
 */
export function isValidPerpPrice(price: string, szDecimals: number): boolean {
  if (!Number.isInteger(szDecimals) || szDecimals < 0 || szDecimals > PERP_MAX_PRICE_DECIMALS) {
    return false;
  }
  const trimmed = price.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/.test(trimmed)) {
    return false;
  }
  const parsed = parsePositiveDecimal(trimmed);
  if (parsed === null) {
    return false;
  }
  if (parsed.isInteger()) {
    return true;
  }
  const maxDecimals = Math.max(0, PERP_MAX_PRICE_DECIMALS - szDecimals);
  const fractionalDigits = trimmed.includes(".") ? (trimmed.split(".")[1]?.length ?? 0) : 0;
  if (fractionalDigits > maxDecimals) {
    return false;
  }
  return parsed.precision(false) <= MAX_PRICE_SIG_FIGS;
}

/**
 * Formats an order size in base units by ALWAYS rounding **DOWN** (`ROUND_DOWN`) to the asset's
 * `szDecimals` so orders can never accidentally exceed user-intended notional or margin.
 *
 * Returns `"0"` when the floored size is zero; callers must reject `"0"` before signing.
 */
export function formatPerpSize(size: string | Decimal, szDecimals: number): string {
  if (!Number.isInteger(szDecimals) || szDecimals < 0 || szDecimals > 8) {
    throw new Error(`Invalid szDecimals (${String(szDecimals)})`);
  }
  const parsed = parseDecimal(size);
  if (parsed === null || parsed.lte(0)) {
    return "0";
  }
  const floored = parsed.toDecimalPlaces(szDecimals, Decimal.ROUND_DOWN);
  return decimalToCanonicalString(floored);
}

/**
 * Converts a USD notional input into base asset size rounded **DOWN** to `szDecimals`.
 * Returns `"0"` when either input is non-positive or the resulting floored size is zero.
 */
export function usdToBaseSize(
  usdNotional: string,
  referencePrice: string,
  szDecimals: number,
): string {
  const usd = parsePositiveDecimal(usdNotional);
  const px = parsePositiveDecimal(referencePrice);
  if (usd === null || px === null) {
    return "0";
  }
  return formatPerpSize(usd.div(px), szDecimals);
}

/**
 * Computes exact USD notional (`baseSize * referencePrice`) as a 2-decimal display string or exact string.
 */
export function baseToUsdNotional(baseSize: string, referencePrice: string): string {
  const sz = parsePositiveDecimal(baseSize);
  const px = parsePositiveDecimal(referencePrice);
  if (sz === null || px === null) {
    return "0";
  }
  return decimalToCanonicalString(sz.mul(px));
}

/**
 * Enforces Hyperliquid's $10 USD minimum order notional for opening orders while explicitly
 * exempting `reduceOnly` orders (so positions below $10 can always be exited).
 */
export function validateMinNotional(
  baseSize: string,
  referencePrice: string,
  reduceOnly: boolean,
): MinNotionalCheck {
  const sz = parsePositiveDecimal(baseSize);
  const px = parsePositiveDecimal(referencePrice);
  if (sz === null || px === null) {
    return {
      valid: false,
      notionalUsd: "0",
      reason: "Order size and price must be greater than zero.",
    };
  }

  const notional = sz.mul(px);
  const notionalUsd = notional.toFixed(2, Decimal.ROUND_DOWN);

  if (reduceOnly) {
    return { valid: true, notionalUsd };
  }

  if (notional.lt(MIN_ORDER_NOTIONAL_USD)) {
    return {
      valid: false,
      notionalUsd,
      reason: `Minimum order value is $${MIN_ORDER_NOTIONAL_USD} USD (current: $${notionalUsd}).`,
    };
  }

  return { valid: true, notionalUsd };
}

/** Chart and display price precision specification aligned with Hyperliquid tick rules. */
export interface ChartPriceFormat {
  /** Number of decimal places (`0..6`). */
  precision: number;
  /** Minimum tick increment (`10^-precision`) for Lightweight Charts `priceFormat.minMove`. */
  minMove: number;
}

/**
 * Derives exact display & TradingView Lightweight Charts `priceFormat` precision from a
 * coin's current reference price and `szDecimals` following Hyperliquid's `6 - szDecimals`
 * and 5-significant-figure rules.
 *
 * Examples:
 * - ZORA (`~0.004123`, `szDecimals = 0`): `precision = 6`, `minMove = 0.000001`
 * - SOL (`~185.23`, `szDecimals = 2`): `precision = 2`, `minMove = 0.01`
 * - ETH (`~1423.9`, `szDecimals = 4`): `precision = 1`, `minMove = 0.1`
 * - BTC (`~44716`, `szDecimals = 5`): `precision = 0`, `minMove = 1`
 */
export function deriveChartPriceFormat(
  referencePrice: string | Decimal | null | undefined,
  szDecimals: number,
): ChartPriceFormat {
  const safeSzDecimals = Number.isInteger(szDecimals)
    ? Math.min(PERP_MAX_PRICE_DECIMALS, Math.max(0, szDecimals))
    : 2;
  const maxDecimals = Math.max(0, PERP_MAX_PRICE_DECIMALS - safeSzDecimals);

  const parsed =
    referencePrice !== null && referencePrice !== undefined
      ? parsePositiveDecimal(referencePrice)
      : null;

  if (parsed === null) {
    const fallbackPrecision = Math.min(maxDecimals, 4);
    const minMove = new Decimal(10).pow(-fallbackPrecision).toNumber();
    return { precision: fallbackPrecision, minMove };
  }

  // Allowed fractional digits for 5 significant figures: max(0, 4 - floor(log10(price)))
  const sigFigDecimals = Math.max(0, MAX_PRICE_SIG_FIGS - 1 - parsed.e);
  const precision = Math.min(maxDecimals, sigFigDecimals);
  const minMove = new Decimal(10).pow(-precision).toNumber();

  return { precision, minMove };
}

/**
 * Formats a numeric string with thousands separators and fixed decimals for terminal UI display
 * strictly via `Decimal` (never `Number.prototype.toFixed`).
 */
export function formatDisplayNumber(
  raw: string | Decimal | null | undefined,
  decimals: number,
  fallback = "—",
): string {
  if (raw === null || raw === undefined) {
    return fallback;
  }
  const parsed = parseDecimal(raw);
  if (parsed === null) {
    return fallback;
  }
  const fixed = parsed.toFixed(decimals, Decimal.ROUND_HALF_UP);
  const isNegative = fixed.startsWith("-");
  const unsigned = isNegative ? fixed.slice(1) : fixed;
  const parts = unsigned.split(".");
  const intPart = parts[0] ?? "0";
  const fracPart = parts[1];
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const prefix = isNegative ? "-" : "";
  return fracPart !== undefined ? `${prefix}${withCommas}.${fracPart}` : `${prefix}${withCommas}`;
}
