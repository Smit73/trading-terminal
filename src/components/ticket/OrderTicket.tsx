"use client";

import { useMemo, useState } from "react";
import { AlertTriangleIcon, ChevronDownIcon, LockIcon } from "@/components/icons/Icons";
import { useActiveAccountView } from "@/hooks/useActiveAccountView";
import { useTradingExecution } from "@/hooks/useTradingExecution";
import { evaluateBuilderAttachment } from "@/lib/hyperliquid/builder";
import { getHyperliquidConfig } from "@/lib/hyperliquid/config";
import {
  buildPerpOrderPayload,
  clampAssetConstraints,
  validateTpSlPrices,
} from "@/lib/math/order-builder";
import {
  deriveChartPriceFormat,
  formatDisplayNumber,
  parsePositiveDecimal,
  usdToBaseSize,
  validateMinNotional,
} from "@/lib/math/precision";
import {
  computeMarginPercentageUsdSize,
  estimateLiquidationPrice,
  estimateOrderFees,
  type QuickSizePercent,
} from "@/lib/math/preview";
import { clampSlippagePct } from "@/lib/math/slippage";
import { useDemoStore } from "@/stores/demo-store";
import { useMarketStore } from "@/stores/market-store";
import { useSessionStore } from "@/stores/session-store";
import { useTicketStore } from "@/stores/ticket-store";
import { BuilderFeeBanner } from "./BuilderFeeBanner";

const QUICK_PERCENTS: ReadonlyArray<QuickSizePercent> = [10, 25, 50, 100];

/**
 * Streamlined Liquid-inspired Order Ticket with pro execution controls (Cross/Isolated,
 * dynamic leverage cap, editable IoC slippage with clamp + >2% warning, optional atomic
 * `normalTpsl`, collapsed Advanced `Reduce-Only`/`Post-Only` row, and non-blocking Builder Banner).
 */
export function OrderTicket() {
  const { builder: builderConfig } = getHyperliquidConfig();
  const execution = useTradingExecution();
  const {
    address,
    isAccountActive,
    isDemoMode,
    clearinghouseState: clearinghouse,
    approvedMaxBuilderFeeTenthsBps: approvedMaxBuilderFee,
  } = useActiveAccountView();

  const activeCoin = useMarketStore((s) => s.activeCoin);
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);
  const setMarketDataSource = useMarketStore((s) => s.setMarketDataSource);
  const market = useMarketStore((s) => s.byCoin[s.activeCoin]);
  const ctx = useMarketStore((s) => s.contextsByCoin[s.activeCoin]);

  const activeSession = useSessionStore((s) => s.activeSession);
  const resetPaperAccount = useDemoStore((s) => s.resetPaperAccount);

  const side = useTicketStore((s) => s.side);
  const orderType = useTicketStore((s) => s.orderType);
  const marginMode = useTicketStore((s) => s.marginMode);
  const leverage = useTicketStore((s) => s.leverage);
  const usdSize = useTicketStore((s) => s.usdSize);
  const limitPrice = useTicketStore((s) => s.limitPrice);
  const slippagePct = useTicketStore((s) => s.slippagePct);
  const takeProfitPx = useTicketStore((s) => s.takeProfitPx);
  const stopLossPx = useTicketStore((s) => s.stopLossPx);
  const reduceOnly = useTicketStore((s) => s.reduceOnly);
  const postOnly = useTicketStore((s) => s.postOnly);
  const advancedOpen = useTicketStore((s) => s.advancedOpen);

  const setSide = useTicketStore((s) => s.setSide);
  const setOrderType = useTicketStore((s) => s.setOrderType);
  const setMarginMode = useTicketStore((s) => s.setMarginMode);
  const setLeverage = useTicketStore((s) => s.setLeverage);
  const setUsdSize = useTicketStore((s) => s.setUsdSize);
  const setLimitPrice = useTicketStore((s) => s.setLimitPrice);
  const setSlippagePct = useTicketStore((s) => s.setSlippagePct);
  const setTakeProfitPx = useTicketStore((s) => s.setTakeProfitPx);
  const setStopLossPx = useTicketStore((s) => s.setStopLossPx);
  const setReduceOnly = useTicketStore((s) => s.setReduceOnly);
  const setPostOnly = useTicketStore((s) => s.setPostOnly);
  const toggleAdvanced = useTicketStore((s) => s.toggleAdvanced);
  const pushAlert = useTicketStore((s) => s.pushAlert);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUpdatingLeverage, setIsUpdatingLeverage] = useState(false);

  const maxLeverage = market?.maxLeverage ?? 20;
  const onlyIsolated = market?.onlyIsolated ?? false;
  const szDecimals = market?.szDecimals ?? 4;
  const markPx = ctx?.markPx ?? "";
  const effectiveEntryRefPx =
    orderType === "limit" && limitPrice.trim().length > 0 ? limitPrice : markPx;

  const availableMarginUsd = clearinghouse?.withdrawable ?? "0";

  // Hard-clamped slippage inspection (warning banner strictly above 2%)
  const slippageCheck = useMemo(() => clampSlippagePct(slippagePct), [slippagePct]);

  // Base size rounded DOWN to szDecimals
  const baseSize = useMemo(
    () => usdToBaseSize(usdSize, effectiveEntryRefPx, szDecimals),
    [usdSize, effectiveEntryRefPx, szDecimals],
  );

  const notionalCheck = useMemo(
    () => validateMinNotional(baseSize, effectiveEntryRefPx, reduceOnly),
    [baseSize, effectiveEntryRefPx, reduceOnly],
  );

  // Builder code gating (disabled in Paper Demo; auto-omits self-builder, reduceOnly exits, and unapproved wallets)
  const builderDecision = useMemo(
    () =>
      evaluateBuilderAttachment({
        builderConfig: isDemoMode ? null : builderConfig,
        connectedAddress: address ?? undefined,
        approvedMaxFeeTenthsBps: approvedMaxBuilderFee,
        isExitOrCancelAction: reduceOnly,
      }),
    [isDemoMode, builderConfig, address, approvedMaxBuilderFee, reduceOnly],
  );

  // Live TP/SL directional validation
  const tpslValidation = useMemo(() => {
    if (reduceOnly || (takeProfitPx.trim() === "" && stopLossPx.trim() === "")) {
      return { valid: true };
    }
    return validateTpSlPrices({
      isLong: side === "long",
      referencePrice: effectiveEntryRefPx,
      takeProfitPx,
      stopLossPx,
    });
  }, [reduceOnly, takeProfitPx, stopLossPx, side, effectiveEntryRefPx]);

  // Estimated fees & liquidation preview
  const feeEstimate = useMemo(
    () =>
      estimateOrderFees(notionalCheck.notionalUsd, {
        isTaker: orderType === "market" || !postOnly,
        builderFeeTenthsBps: builderDecision.builderParam?.f ?? null,
      }),
    [notionalCheck.notionalUsd, orderType, postOnly, builderDecision.builderParam],
  );

  const estLiqPx = useMemo(
    () =>
      estimateLiquidationPrice({
        entryPrice: effectiveEntryRefPx,
        isLong: side === "long",
        leverage,
        maxLeverage,
        isCross: marginMode === "cross",
        availableCrossMarginUsd: availableMarginUsd,
        notionalUsd: notionalCheck.notionalUsd,
      }),
    [
      effectiveEntryRefPx,
      side,
      leverage,
      maxLeverage,
      marginMode,
      availableMarginUsd,
      notionalCheck.notionalUsd,
    ],
  );

  const handleApplyLeverage = async (nextLeverage: number, nextMode: "cross" | "isolated") => {
    if (!market) return;
    const enforced = clampAssetConstraints({
      requestedLeverage: nextLeverage,
      requestedMarginMode: nextMode,
      maxLeverage: market.maxLeverage,
      onlyIsolated: market.onlyIsolated,
    });
    setLeverage(enforced.leverage);
    setMarginMode(enforced.marginMode);

    if (!isAccountActive || isReadOnlyMainnet) return;

    setIsUpdatingLeverage(true);
    try {
      await execution.updateLeverage({
        assetIndex: market.assetIndex,
        coin: market.coin,
        isCross: enforced.marginMode === "cross",
        leverage: enforced.leverage,
      });
      pushAlert(
        "info",
        `Updated ${market.displaySymbol} to ${String(enforced.leverage)}x (${enforced.marginMode}).`,
      );
    } catch (err: unknown) {
      pushAlert("warning", err instanceof Error ? err.message : "Failed to update leverage.");
    } finally {
      setIsUpdatingLeverage(false);
    }
  };

  const handleQuickPercent = (pct: QuickSizePercent) => {
    const computedUsd = computeMarginPercentageUsdSize(availableMarginUsd, leverage, pct);
    if (computedUsd === "0") {
      pushAlert(
        "info",
        "Available margin is $0.00 on Testnet; enter a USD size manually or deposit.",
      );
      return;
    }
    setUsdSize(computedUsd);
  };

  const handleSlippageBlur = () => {
    const clamped = clampSlippagePct(slippagePct);
    setSlippagePct(clamped.slippagePct);
  };

  const handleSubmit = async () => {
    if (isReadOnlyMainnet) {
      pushAlert(
        "warning",
        "Order submission is disabled in Mainnet Data (View Only) mode. Switch back to Testnet Trading.",
      );
      return;
    }
    if (!market) {
      pushAlert("warning", "Market metadata is still loading.");
      return;
    }
    if (!isAccountActive) {
      pushAlert("warning", "Connect your wallet or enable Paper Demo Mode to place orders.");
      return;
    }

    const clampedSlip = clampSlippagePct(slippagePct);
    setSlippagePct(clampedSlip.slippagePct);

    const built = buildPerpOrderPayload({
      assetIndex: market.assetIndex,
      szDecimals: market.szDecimals,
      isLong: side === "long",
      orderType,
      baseSize,
      limitPrice: orderType === "limit" ? limitPrice : undefined,
      referencePrice: markPx,
      slippagePct: clampedSlip.slippagePct,
      reduceOnly,
      postOnly: orderType === "limit" ? postOnly : false,
      takeProfitPx: reduceOnly ? undefined : takeProfitPx,
      stopLossPx: reduceOnly ? undefined : stopLossPx,
      builder: builderDecision.builderParam,
    });

    if (!built.ok) {
      pushAlert("warning", built.error);
      return;
    }

    setIsSubmitting(true);
    try {
      const analysis = await execution.placeOrder({
        coin: market.coin,
        payload: built.payload,
        requestedEntrySize: built.normalizedSize,
        isIocEntry: orderType === "market",
        expectedChildCount: built.expectedChildCount,
      });

      // Persist critical alert when an IOC normalTpsl fill leaves an unprotected position!
      pushAlert(analysis.severity, analysis.summary, analysis.unprotectedPosition);

      if (!analysis.unprotectedPosition && analysis.severity !== "danger") {
        setUsdSize("");
        setTakeProfitPx("");
        setStopLossPx("");
      }
    } catch (err: unknown) {
      pushAlert("danger", err instanceof Error ? err.message : "Order submission failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const isLong = side === "long";
  const hasSizeInput = parsePositiveDecimal(usdSize) !== null;

  return (
    <aside
      aria-label="Order Ticket"
      className="flex w-full shrink-0 flex-col gap-3 border-t border-[#181f2e] bg-[#0b0e14] p-3 lg:w-80 lg:border-l lg:border-t-0"
    >
      {/* Paper Demo Mode Status Card */}
      {isDemoMode ? (
        <div
          role="status"
          className="rounded-lg border border-violet-400/40 bg-violet-500/10 p-2.5 text-[11px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-violet-200">PAPER DEMO · $10,000 Paper</span>
            <button
              type="button"
              onClick={() => {
                resetPaperAccount();
                pushAlert("info", "Paper Demo balance reset to $10,000.00.");
              }}
              className="rounded bg-violet-500/20 px-2 py-0.5 text-[10px] font-semibold text-violet-100 transition hover:bg-violet-500/35"
            >
              Reset $10k
            </button>
          </div>
          <p className="mt-1 text-[10px] leading-snug text-[#a6b0c3]">
            Live Mainnet prices &amp; orderbook. Client-side paper fills only; real wallet signing
            is disabled.
          </p>
        </div>
      ) : null}

      {/* Read-Only Mainnet Market Data Lock Banner */}
      {!isDemoMode && isReadOnlyMainnet ? (
        <div
          role="status"
          className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-2.5 text-[11px]"
        >
          <div className="flex items-start gap-2">
            <LockIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold text-sky-200">Mainnet Data (View Only)</p>
              <p className="text-[10px] leading-snug text-[#9ca6b8]">
                Order submission and leverage updates are hard-disabled so Testnet and Mainnet asset
                indices can never mix.
              </p>
              <button
                type="button"
                onClick={() => setMarketDataSource("testnet")}
                className="mt-1 rounded-md bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/30"
              >
                Switch to Testnet Trading
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Non-blocking 1-Click Builder Fee Banner */}
      {!isDemoMode && !isReadOnlyMainnet && builderConfig && builderDecision.showApprovalBanner ? (
        <BuilderFeeBanner builderConfig={builderConfig} />
      ) : null}

      {/* Margin Mode + Leverage Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 rounded-lg border border-[#1a2130] bg-[#0e121b] p-0.5 text-[11px]">
          <button
            type="button"
            disabled={onlyIsolated || isUpdatingLeverage || isReadOnlyMainnet}
            onClick={() => void handleApplyLeverage(leverage, "cross")}
            className={`flex-1 rounded-md py-1 font-medium transition ${
              marginMode === "cross"
                ? "bg-[#1a2336] text-[#eef2f8]"
                : "text-[#7d8799] hover:text-[#cfd7e6]"
            } disabled:cursor-not-allowed disabled:opacity-40`}
            title={onlyIsolated ? `${activeCoin}-PERP supports Isolated margin only` : undefined}
          >
            Cross
          </button>
          <button
            type="button"
            disabled={isUpdatingLeverage || isReadOnlyMainnet}
            onClick={() => void handleApplyLeverage(leverage, "isolated")}
            className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1 font-medium transition ${
              marginMode === "isolated"
                ? "bg-[#1a2336] text-[#eef2f8]"
                : "text-[#7d8799] hover:text-[#cfd7e6]"
            } disabled:cursor-not-allowed disabled:opacity-40`}
          >
            {onlyIsolated ? <LockIcon className="h-3 w-3 text-amber-400" /> : null}
            <span>Isolated</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 rounded-lg border border-[#1a2130] bg-[#0e121b] px-2.5 py-1 text-xs">
          <span className="text-[10px] text-[#6d7789]">Lev</span>
          <select
            aria-label="Leverage"
            value={leverage}
            disabled={isUpdatingLeverage || isReadOnlyMainnet}
            onChange={(e) => {
              const nextLev = Number(e.target.value);
              void handleApplyLeverage(nextLev, marginMode);
            }}
            className="font-mono-num bg-transparent font-semibold text-[#eef2f8] focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          >
            {[1, 2, 3, 5, 10, 15, 20, 25, 40, 50]
              .filter((v) => v <= maxLeverage)
              .concat(
                [1, 2, 3, 5, 10, 15, 20, 25, 40, 50].includes(maxLeverage) ? [] : [maxLeverage],
              )
              .sort((a, b) => a - b)
              .map((lev) => (
                <option key={lev} value={lev} className="bg-[#0d1118] text-[#eef2f8]">
                  {lev}x
                </option>
              ))}
          </select>
        </div>
      </div>

      {/* Long / Short Segmented Toggle */}
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#1a2130] bg-[#0e121b] p-1">
        <button
          type="button"
          onClick={() => setSide("long")}
          className={`rounded-md py-2 text-xs font-semibold transition ${
            isLong
              ? "bg-emerald-500 text-[#05140d]"
              : "text-[#8a94a6] hover:bg-[#141a26] hover:text-[#eef2f8]"
          }`}
        >
          Long
        </button>
        <button
          type="button"
          onClick={() => setSide("short")}
          className={`rounded-md py-2 text-xs font-semibold transition ${
            !isLong
              ? "bg-rose-500 text-[#18050a]"
              : "text-[#8a94a6] hover:bg-[#141a26] hover:text-[#eef2f8]"
          }`}
        >
          Short
        </button>
      </div>

      {/* Market / Limit Tabs */}
      <div className="flex items-center justify-between border-b border-[#181f2e] text-xs">
        <div className="flex gap-4">
          <button
            type="button"
            onClick={() => setOrderType("market")}
            className={`border-b-2 pb-1.5 font-medium transition ${
              orderType === "market"
                ? "border-[#eef2f8] text-[#eef2f8]"
                : "border-transparent text-[#7d8799] hover:text-[#cfd7e6]"
            }`}
          >
            Market
          </button>
          <button
            type="button"
            onClick={() => setOrderType("limit")}
            className={`border-b-2 pb-1.5 font-medium transition ${
              orderType === "limit"
                ? "border-[#eef2f8] text-[#eef2f8]"
                : "border-transparent text-[#7d8799] hover:text-[#cfd7e6]"
            }`}
          >
            Limit
          </button>
        </div>
        <span className="font-mono-num pb-1.5 text-[10px] text-[#7d8799]">
          Avail ${formatDisplayNumber(availableMarginUsd, 2)}
        </span>
      </div>

      {/* Limit Price OR Editable IoC Slippage */}
      {orderType === "limit" ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#7d8799]">
            <label htmlFor="ticket-limit-price">Limit Price (USD)</label>
            <button
              type="button"
              onClick={() => {
                if (markPx) setLimitPrice(markPx);
              }}
              className="text-[10px] font-medium text-sky-400 hover:text-sky-300"
            >
              Use Mark
            </button>
          </div>
          <input
            id="ticket-limit-price"
            type="text"
            inputMode="decimal"
            value={limitPrice}
            onChange={(e) => setLimitPrice(e.target.value)}
            placeholder={markPx || "0.00"}
            className="font-mono-num w-full rounded-lg border border-[#1d2536] bg-[#0e121b] px-3 py-2 text-xs text-[#eef2f8] placeholder-[#556075] focus:border-[#364666] focus:outline-none"
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#7d8799]">
            <label htmlFor="ticket-slippage">Max Slippage (IoC · 0.05%–5%)</label>
            <span className="font-mono-num text-[10px] text-[#6d7789]">Default 0.5%</span>
          </div>
          <div className="relative">
            <input
              id="ticket-slippage"
              type="text"
              inputMode="decimal"
              value={slippagePct}
              onChange={(e) => setSlippagePct(e.target.value)}
              onBlur={handleSlippageBlur}
              className="font-mono-num w-full rounded-lg border border-[#1d2536] bg-[#0e121b] px-3 py-1.5 pr-7 text-xs text-[#eef2f8] focus:border-[#364666] focus:outline-none"
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-[#7d8799]">
              %
            </span>
          </div>
          {slippageCheck.showHighSlippageWarning ? (
            <div className="flex items-start gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
              <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                High slippage ({slippageCheck.slippagePct}%) risks sweeping thin book liquidity.
              </span>
            </div>
          ) : null}
        </div>
      )}

      {/* USD Size Input + Quick Percentage Buttons */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-[#7d8799]">
          <label htmlFor="ticket-usd-size">Size (USD Notional)</label>
          <span className="font-mono-num text-[10px] text-[#9ca6b8]">
            ≈ {baseSize} {activeCoin}
          </span>
        </div>
        <div className="relative">
          <input
            id="ticket-usd-size"
            type="text"
            inputMode="decimal"
            value={usdSize}
            onChange={(e) => setUsdSize(e.target.value)}
            placeholder="0.00"
            className="font-mono-num w-full rounded-lg border border-[#1d2536] bg-[#0e121b] px-3 py-2 pr-12 text-xs text-[#eef2f8] placeholder-[#556075] focus:border-[#364666] focus:outline-none"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#7d8799]">
            USD
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {QUICK_PERCENTS.map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => handleQuickPercent(pct)}
              className="rounded-md border border-[#1a2130] bg-[#0e121b] py-1 text-[11px] font-medium text-[#8a94a6] transition hover:border-[#2e3a54] hover:text-[#eef2f8]"
            >
              {pct}%
            </button>
          ))}
        </div>

        {hasSizeInput && !notionalCheck.valid && notionalCheck.reason ? (
          <p className="text-[11px] text-amber-300">{notionalCheck.reason}</p>
        ) : null}
      </div>

      {/* Optional Atomic TP / SL Inputs */}
      {!reduceOnly ? (
        <div className="space-y-1.5">
          <span className="text-[11px] text-[#7d8799]">TP / SL (Optional · Market Trigger)</span>
          <div className="grid grid-cols-2 gap-2">
            <input
              aria-label="Take Profit Price"
              type="text"
              inputMode="decimal"
              value={takeProfitPx}
              onChange={(e) => setTakeProfitPx(e.target.value)}
              placeholder="Take Profit"
              className="font-mono-num rounded-lg border border-[#1d2536] bg-[#0e121b] px-2.5 py-1.5 text-xs text-[#eef2f8] placeholder-[#556075] focus:border-emerald-500/50 focus:outline-none"
            />
            <input
              aria-label="Stop Loss Price"
              type="text"
              inputMode="decimal"
              value={stopLossPx}
              onChange={(e) => setStopLossPx(e.target.value)}
              placeholder="Stop Loss"
              className="font-mono-num rounded-lg border border-[#1d2536] bg-[#0e121b] px-2.5 py-1.5 text-xs text-[#eef2f8] placeholder-[#556075] focus:border-rose-500/50 focus:outline-none"
            />
          </div>
          {!tpslValidation.valid && tpslValidation.error ? (
            <p className="text-[11px] text-rose-300">{tpslValidation.error}</p>
          ) : null}
        </div>
      ) : null}

      {/* Collapsed Advanced Execution Controls (Reduce-Only + Post-Only ALO) */}
      <div className="rounded-lg border border-[#181f2e] bg-[#0e121b]">
        <button
          type="button"
          onClick={toggleAdvanced}
          aria-expanded={advancedOpen}
          className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-medium text-[#8a94a6] transition hover:text-[#eef2f8]"
        >
          <span>Advanced</span>
          <ChevronDownIcon
            className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? "rotate-180" : ""}`}
          />
        </button>

        {advancedOpen ? (
          <div className="flex items-center justify-between gap-3 border-t border-[#181f2e] px-3 py-2 text-[11px] text-[#cfd7e6]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={reduceOnly}
                onChange={(e) => setReduceOnly(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#2c364d] bg-[#0b0e14] accent-emerald-500"
              />
              <span>Reduce-Only</span>
            </label>

            <label
              className={`flex items-center gap-1.5 ${
                orderType === "market" ? "cursor-not-allowed opacity-40" : "cursor-pointer"
              }`}
              title={
                orderType === "market" ? "Post-Only (ALO) requires Limit order mode" : undefined
              }
            >
              <input
                type="checkbox"
                disabled={orderType === "market"}
                checked={postOnly}
                onChange={(e) => setPostOnly(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#2c364d] bg-[#0b0e14] accent-emerald-500"
              />
              <span>Post-Only (ALO)</span>
            </label>
          </div>
        ) : null}
      </div>

      {/* Liquidation & Fee Preview */}
      <div className="space-y-1 rounded-lg border border-[#161c28] bg-[#090c12] p-2.5 text-[11px]">
        <div className="flex items-center justify-between">
          <span className="text-[#6d7789]">Est. Liq. Price</span>
          <span className="font-mono-num text-amber-300">
            {estLiqPx
              ? `$${formatDisplayNumber(estLiqPx, deriveChartPriceFormat(effectiveEntryRefPx, szDecimals).precision)}`
              : "—"}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[#6d7789]">Est. Fee ({feeEstimate.effectiveRatePct}%)</span>
          <span className="font-mono-num text-[#cfd7e6]">${feeEstimate.totalFeeUsd}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[#6d7789]">Signing Mode</span>
          <span
            className={
              isDemoMode
                ? "text-violet-300"
                : isReadOnlyMainnet
                  ? "text-sky-300"
                  : activeSession
                    ? "text-emerald-400"
                    : "text-[#8a94a6]"
            }
          >
            {isDemoMode
              ? "Paper Engine (No Wallet)"
              : isReadOnlyMainnet
                ? "Disabled (View Only)"
                : activeSession
                  ? "1-Click Session Agent"
                  : "Main Wallet Prompt"}
          </span>
        </div>
      </div>

      {/* Primary Order Submit CTA */}
      <button
        type="button"
        disabled={
          isReadOnlyMainnet ||
          isSubmitting ||
          !isAccountActive ||
          !market ||
          !notionalCheck.valid ||
          !tpslValidation.valid
        }
        onClick={() => void handleSubmit()}
        className={`mt-auto w-full rounded-lg py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
          isReadOnlyMainnet
            ? "border border-sky-500/35 bg-sky-500/12 text-sky-300"
            : isLong
              ? "bg-emerald-500 text-[#05140d] hover:bg-emerald-400"
              : "bg-rose-500 text-[#18050a] hover:bg-rose-400"
        }`}
      >
        {isReadOnlyMainnet
          ? "View Only — Order Submission Disabled"
          : !isAccountActive
            ? "Connect Wallet to Trade"
            : isSubmitting
              ? "Submitting..."
              : isDemoMode
                ? `Paper ${isLong ? "Long" : "Short"} ${activeCoin}-PERP`
                : `${isLong ? "Long" : "Short"} ${activeCoin}-PERP`}
      </button>
    </aside>
  );
}
