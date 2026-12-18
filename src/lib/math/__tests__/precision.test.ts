import { describe, expect, it } from "vitest";
import {
  baseToUsdNotional,
  deriveChartPriceFormat,
  formatDisplayNumber,
  formatPerpPrice,
  formatPerpSize,
  isValidPerpPrice,
  usdToBaseSize,
  validateMinNotional,
} from "../precision";
import {
  clampSlippagePct,
  computeIocLimitPrice,
  computeTriggerMarketLimitPrice,
} from "../slippage";
import {
  computeMarginPercentageUsdSize,
  estimateLiquidationPrice,
  estimateOrderFees,
} from "../preview";

describe("Hyperliquid perps price tick & size precision", () => {
  it("enforces 5 significant figures and 6 - szDecimals cap for non-integers", () => {
    // BTC-like asset: szDecimals = 5 -> maxDecimals = 1
    expect(formatPerpPrice("85123.45", 5, "nearest")).toBe("85123");
    expect(formatPerpPrice("8512.39", 5, "nearest")).toBe("8512.4");
    expect(formatPerpPrice("8512.39", 5, "down")).toBe("8512.3");

    // ETH-like asset: szDecimals = 4 -> maxDecimals = 2
    expect(formatPerpPrice("3456.789", 4, "nearest")).toBe("3456.8");
    expect(formatPerpPrice("345.678", 4, "nearest")).toBe("345.68");
    expect(formatPerpPrice("34.5678", 4, "down")).toBe("34.56");

    // Low-price asset: szDecimals = 1 -> maxDecimals = 5
    expect(formatPerpPrice("0.0123456", 1, "nearest")).toBe("0.01235");
    expect(formatPerpPrice("0.0123456", 1, "down")).toBe("0.01234");
    expect(formatPerpPrice("0.0123456", 1, "up")).toBe("0.01235");

    // szDecimals = 0 -> maxDecimals = 6, 5 sig figs still constrains mid-priced decimals
    expect(formatPerpPrice("0.00123456", 0, "down")).toBe("0.001234");
  });

  it("honors Hyperliquid's integer-price exception regardless of significant figures", () => {
    expect(formatPerpPrice("123456", 5)).toBe("123456");
    expect(isValidPerpPrice("123456", 5)).toBe(true);
    expect(isValidPerpPrice("12345.6", 5)).toBe(false);
    expect(formatPerpPrice("12345.6", 5, "nearest")).toBe("12346");
    expect(formatPerpPrice("12345.6", 5, "down")).toBe("12345");
  });

  it("strips trailing zeros and rejects non-canonical strings", () => {
    expect(formatPerpPrice("100.500", 3)).toBe("100.5");
    expect(formatPerpPrice("100.00", 3)).toBe("100");
    expect(isValidPerpPrice("100.50", 3)).toBe(false);
    expect(isValidPerpPrice("100.5", 3)).toBe(true);
    expect(isValidPerpPrice("0.01234", 1)).toBe(true);
    expect(isValidPerpPrice("0.012345", 1)).toBe(false);
  });

  it("throws on non-positive or malformed prices", () => {
    expect(() => formatPerpPrice("0", 4)).toThrow();
    expect(() => formatPerpPrice("-10", 4)).toThrow();
    expect(() => formatPerpPrice("abc", 4)).toThrow();
    expect(() => formatPerpPrice("100", 7)).toThrow();
  });

  it("ALWAYS rounds order sizes DOWN to szDecimals (never up)", () => {
    expect(formatPerpSize("0.12349", 4)).toBe("0.1234");
    expect(formatPerpSize("1.9999", 2)).toBe("1.99");
    expect(formatPerpSize("10.9", 0)).toBe("10");
    expect(formatPerpSize("0.000009", 5)).toBe("0");
    expect(formatPerpSize("2.5000", 4)).toBe("2.5");
  });

  it("converts USD notional to floored base size without floating-point drift", () => {
    // 100 / 3 = 33.3333... -> floored to 33.33 at szDecimals=2
    expect(usdToBaseSize("100", "3", 2)).toBe("33.33");
    // 0.1 + 0.2 precision check via string decimals
    expect(baseToUsdNotional("0.3", "100.1")).toBe("30.03");
  });

  it("enforces $10 minimum notional on opening orders but exempts reduceOnly exits", () => {
    const belowMinOpen = validateMinNotional("0.09", "100", false);
    expect(belowMinOpen.valid).toBe(false);
    expect(belowMinOpen.notionalUsd).toBe("9.00");

    const exactMinOpen = validateMinNotional("0.1", "100", false);
    expect(exactMinOpen.valid).toBe(true);
    expect(exactMinOpen.notionalUsd).toBe("10.00");

    const dustReduceOnly = validateMinNotional("0.01", "100", true);
    expect(dustReduceOnly.valid).toBe(true);
    expect(dustReduceOnly.notionalUsd).toBe("1.00");
  });

  it("formats display numbers accurately without native float drift", () => {
    expect(formatDisplayNumber("98765.435", 2)).toBe("98,765.44");
    expect(formatDisplayNumber("-1234.5", 2)).toBe("-1,234.50");
    expect(formatDisplayNumber(null, 2)).toBe("—");
  });

  it("derives exact Lightweight Charts priceFormat precision for sub-penny and major tickers", () => {
    // Sub-penny ZORA (~$0.004123, szDecimals = 0): maxDecimals = 6, 5 sig figs = 7 -> precision 6
    expect(deriveChartPriceFormat("0.004123", 0)).toEqual({
      precision: 6,
      minMove: 0.000001,
    });
    // Mid-penny ticker (~$0.01234, szDecimals = 1): maxDecimals = 5, 5 sig figs = 6 -> precision 5
    expect(deriveChartPriceFormat("0.01234", 1)).toEqual({
      precision: 5,
      minMove: 0.00001,
    });
    // SOL (~$185.23, szDecimals = 2): maxDecimals = 4, 5 sig figs = 2 -> precision 2
    expect(deriveChartPriceFormat("185.23", 2)).toEqual({
      precision: 2,
      minMove: 0.01,
    });
    // ETH (~$1423.9, szDecimals = 4): maxDecimals = 2, 5 sig figs = 1 -> precision 1
    expect(deriveChartPriceFormat("1423.9", 4)).toEqual({
      precision: 1,
      minMove: 0.1,
    });
    // BTC (~$44716, szDecimals = 5): maxDecimals = 1, 5 sig figs = 0 -> precision 0
    expect(deriveChartPriceFormat("44716", 5)).toEqual({
      precision: 0,
      minMove: 1,
    });
  });
});

describe("slippage clamping & protective price bounds", () => {
  it("hard-clamps slippage to [0.05%, 5%] and triggers warning strictly above 2%", () => {
    expect(clampSlippagePct("0.01")).toEqual({
      slippagePct: "0.05",
      wasClamped: true,
      showHighSlippageWarning: false,
    });
    expect(clampSlippagePct("0.5")).toEqual({
      slippagePct: "0.5",
      wasClamped: false,
      showHighSlippageWarning: false,
    });
    expect(clampSlippagePct("2")).toEqual({
      slippagePct: "2",
      wasClamped: false,
      showHighSlippageWarning: false,
    });
    expect(clampSlippagePct("2.01")).toEqual({
      slippagePct: "2.01",
      wasClamped: false,
      showHighSlippageWarning: true,
    });
    expect(clampSlippagePct("15")).toEqual({
      slippagePct: "5",
      wasClamped: true,
      showHighSlippageWarning: true,
    });
    expect(clampSlippagePct("not-a-number")).toEqual({
      slippagePct: "0.5",
      wasClamped: true,
      showHighSlippageWarning: false,
    });
  });

  it("computes directional tick-aligned IoC bounds (up for Buy, down for Sell)", () => {
    // 1000 * 1.005 = 1005 (exact)
    expect(computeIocLimitPrice("1000", true, "0.5", 4)).toBe("1005");
    // 1000 * 0.995 = 995
    expect(computeIocLimitPrice("1000", false, "0.5", 4)).toBe("995");
    // BTC at 85000 with 0.5% buy -> 85425; sell -> 84575
    expect(computeIocLimitPrice("85000", true, "0.5", 5)).toBe("85425");
    expect(computeIocLimitPrice("85000", false, "0.5", 5)).toBe("84575");
  });

  it("computes worst-acceptable limit price past triggerPx for market TP/SL stops", () => {
    // Closing Long (sell): trigger 90000, 8% below -> 82800
    expect(computeTriggerMarketLimitPrice("90000", false, 5)).toBe("82800");
    // Closing Short (buy): trigger 90000, 8% above -> 97200
    expect(computeTriggerMarketLimitPrice("90000", true, 5)).toBe("97200");
  });
});

describe("margin sizing, fee & liquidation previews", () => {
  it("computes percentage USD sizing with a 0.5% fee safety cushion at 100%", () => {
    expect(computeMarginPercentageUsdSize("1000", 10, 25)).toBe("2500.00");
    expect(computeMarginPercentageUsdSize("1000", 10, 100)).toBe("9950.00");
  });

  it("estimates taker/maker exchange fees plus approved builder fee in tenths of bps", () => {
    // $10,000 notional, taker 4.5 bps ($4.50) + builder 10 tenths bps = 1 bps ($1.00) -> $5.50
    const withBuilder = estimateOrderFees("10000", {
      isTaker: true,
      builderFeeTenthsBps: 10,
    });
    expect(withBuilder.exchangeFeeUsd).toBe("4.5000");
    expect(withBuilder.builderFeeUsd).toBe("1.0000");
    expect(withBuilder.totalFeeUsd).toBe("5.5000");
    expect(withBuilder.effectiveRatePct).toBe("0.055");

    const makerNoBuilder = estimateOrderFees("10000", {
      isTaker: false,
      builderFeeTenthsBps: null,
    });
    expect(makerNoBuilder.exchangeFeeUsd).toBe("1.5000");
    expect(makerNoBuilder.builderFeeUsd).toBe("0.0000");
    expect(makerNoBuilder.totalFeeUsd).toBe("1.5000");
  });

  it("estimates sensible directional liquidation prices", () => {
    const longLiq = estimateLiquidationPrice({
      entryPrice: "100000",
      isLong: true,
      leverage: 10,
      maxLeverage: 50,
      isCross: false,
    });
    const shortLiq = estimateLiquidationPrice({
      entryPrice: "100000",
      isLong: false,
      leverage: 10,
      maxLeverage: 50,
      isCross: false,
    });
    expect(longLiq).not.toBeNull();
    expect(shortLiq).not.toBeNull();
    expect(Number(longLiq)).toBeLessThan(100000);
    expect(Number(longLiq)).toBeGreaterThan(85000);
    expect(Number(shortLiq)).toBeGreaterThan(100000);
    expect(Number(shortLiq)).toBeLessThan(115000);
  });
});
