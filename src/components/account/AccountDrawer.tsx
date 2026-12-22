"use client";

import Decimal from "decimal.js";
import { useMemo, useState } from "react";
import { useActiveAccountView } from "@/hooks/useActiveAccountView";
import { formatLocalDateTimeFull, formatLocalFillTime } from "@/lib/hyperliquid/time";
import { useTradingExecution } from "@/hooks/useTradingExecution";
import { buildClosePositionPayload } from "@/lib/math/order-builder";
import { deriveChartPriceFormat, formatDisplayNumber, parseDecimal } from "@/lib/math/precision";
import { computeUnrealizedPnlPct } from "@/lib/math/preview";
import { useMarketStore } from "@/stores/market-store";
import { useTicketStore } from "@/stores/ticket-store";

type AccountTab = "positions" | "orders" | "fills";

/**
 * Bottom Account Drawer presenting Positions (with 1-click reduce-only Close), Open Orders
 * (with Cancel), Recent Fills, and account margin summary. Exits and cancels are never blocked
 * by builder fee approval state.
 */
export function AccountDrawer() {
  const execution = useTradingExecution();
  const {
    isAccountActive,
    isDemoMode,
    clearinghouseState: clearinghouse,
    openOrders,
    fills,
    isLoadingAccount: isLoading,
  } = useActiveAccountView();

  const byCoin = useMarketStore((s) => s.byCoin);
  const contextsByCoin = useMarketStore((s) => s.contextsByCoin);
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);
  const setActiveCoin = useMarketStore((s) => s.setActiveCoin);
  const pushAlert = useTicketStore((s) => s.pushAlert);

  const [tab, setTab] = useState<AccountTab>("positions");
  const [closingCoin, setClosingCoin] = useState<string | null>(null);
  const [cancelingOid, setCancelingOid] = useState<number | null>(null);

  const activePositions = useMemo(() => {
    const raw = clearinghouse?.assetPositions ?? [];
    return raw
      .map((item) => item.position)
      .filter((pos) => {
        const dec = parseDecimal(pos.szi);
        return dec !== null && !dec.isZero();
      });
  }, [clearinghouse]);

  const totalUnrealizedPnl = useMemo(() => {
    let sum = new Decimal(0);
    for (const pos of activePositions) {
      const pnl = parseDecimal(pos.unrealizedPnl);
      if (pnl !== null) {
        sum = sum.plus(pnl);
      }
    }
    return sum;
  }, [activePositions]);

  const handleClosePosition = async (coin: string, szi: string) => {
    if (isReadOnlyMainnet) {
      pushAlert(
        "warning",
        "Switch back to Testnet Trading to close positions (Mainnet Data is view-only).",
      );
      return;
    }
    const market = byCoin[coin];
    const markPx = contextsByCoin[coin]?.markPx;
    if (!market || !markPx) {
      pushAlert("warning", `Live market data unavailable for ${coin}-PERP.`);
      return;
    }

    const built = buildClosePositionPayload({
      assetIndex: market.assetIndex,
      signedPositionSize: szi,
      markPrice: markPx,
      szDecimals: market.szDecimals,
    });

    if (!built.ok) {
      pushAlert("warning", built.error);
      return;
    }

    setClosingCoin(coin);
    try {
      const analysis = await execution.closePosition({
        coin,
        payload: built.payload,
        closeSize: built.closeSize,
      });
      pushAlert(analysis.severity, `${coin}-PERP Close: ${analysis.summary}`);
    } catch (err: unknown) {
      pushAlert("danger", err instanceof Error ? err.message : `Failed to close ${coin}-PERP.`);
    } finally {
      setClosingCoin(null);
    }
  };

  const handleCancelOrder = async (coin: string, oid: number) => {
    if (isReadOnlyMainnet) {
      pushAlert(
        "warning",
        "Switch back to Testnet Trading to cancel orders (Mainnet Data is view-only).",
      );
      return;
    }
    const market = byCoin[coin];
    if (!market) {
      pushAlert("warning", `Cannot resolve core asset index for ${coin}.`);
      return;
    }

    setCancelingOid(oid);
    try {
      await execution.cancelOrder({
        assetIndex: market.assetIndex,
        coin,
        oid,
      });
      pushAlert("info", `Canceled ${coin}-PERP order #${String(oid)}.`);
    } catch (err: unknown) {
      pushAlert(
        "danger",
        err instanceof Error ? err.message : `Failed to cancel order #${String(oid)}.`,
      );
    } finally {
      setCancelingOid(null);
    }
  };

  return (
    <section
      aria-label="Account Drawer"
      className="flex min-h-[210px] flex-col border-t border-[#181f2e] bg-[#0b0e14]"
    >
      {/* Tab Header + Account Equity Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#181f2e] px-4 py-2">
        <div className="flex items-center gap-4 text-xs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "positions"}
            onClick={() => setTab("positions")}
            className={`flex items-center gap-1.5 font-medium transition ${
              tab === "positions" ? "text-[#eef2f8]" : "text-[#7d8799] hover:text-[#cfd7e6]"
            }`}
          >
            <span>Positions</span>
            <span className="font-mono-num rounded bg-[#161d2b] px-1.5 py-0.5 text-[10px] text-[#9ca6b8]">
              {activePositions.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "orders"}
            onClick={() => setTab("orders")}
            className={`flex items-center gap-1.5 font-medium transition ${
              tab === "orders" ? "text-[#eef2f8]" : "text-[#7d8799] hover:text-[#cfd7e6]"
            }`}
          >
            <span>Open Orders</span>
            <span className="font-mono-num rounded bg-[#161d2b] px-1.5 py-0.5 text-[10px] text-[#9ca6b8]">
              {openOrders.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "fills"}
            onClick={() => setTab("fills")}
            className={`flex items-center gap-1.5 font-medium transition ${
              tab === "fills" ? "text-[#eef2f8]" : "text-[#7d8799] hover:text-[#cfd7e6]"
            }`}
          >
            <span>Recent Fills</span>
            <span className="font-mono-num rounded bg-[#161d2b] px-1.5 py-0.5 text-[10px] text-[#9ca6b8]">
              {fills.length}
            </span>
          </button>
        </div>

        {/* Account Margin Summary */}
        <div className="font-mono-num flex flex-wrap items-center gap-4 text-[11px] text-[#8a94a6]">
          {isDemoMode ? (
            <span className="rounded border border-violet-400/40 bg-violet-500/15 px-1.5 py-0.5 font-sans text-[10px] font-semibold tracking-wider text-violet-200">
              PAPER
            </span>
          ) : null}
          <span>
            Equity{" "}
            <strong className="font-medium text-[#eef2f8]">
              ${formatDisplayNumber(clearinghouse?.marginSummary.accountValue, 2, "0.00")}
            </strong>
          </span>
          <span>
            Available{" "}
            <strong className="font-medium text-[#eef2f8]">
              ${formatDisplayNumber(clearinghouse?.withdrawable, 2, "0.00")}
            </strong>
          </span>
          <span className="hidden sm:inline">
            Margin Used{" "}
            <strong className="font-medium text-[#cfd7e6]">
              ${formatDisplayNumber(clearinghouse?.marginSummary.totalMarginUsed, 2, "0.00")}
            </strong>
          </span>
          <span>
            uPnL{" "}
            <strong
              className={`font-medium ${
                totalUnrealizedPnl.gte(0) ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {totalUnrealizedPnl.gte(0) ? "+" : ""}${totalUnrealizedPnl.toFixed(2)}
            </strong>
          </span>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-x-auto">
        {!isAccountActive ? (
          <div className="flex h-36 items-center justify-center text-xs text-[#6d7789]">
            Connect your EVM wallet or click Demo Mode ($10,000 paper) above to view positions, open
            orders, and fills.
          </div>
        ) : isLoading && !clearinghouse ? (
          <div className="flex h-36 items-center justify-center text-xs text-[#6d7789]">
            Loading account state...
          </div>
        ) : tab === "positions" ? (
          activePositions.length === 0 ? (
            <div className="flex h-36 items-center justify-center text-xs text-[#6d7789]">
              No open perpetual positions.
            </div>
          ) : (
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-[#161c28] text-[10px] uppercase tracking-wider text-[#657084]">
                <tr>
                  <th className="px-4 py-2 font-medium">Market</th>
                  <th className="px-3 py-2 font-medium">Side / Lev</th>
                  <th className="px-3 py-2 text-right font-medium">Size</th>
                  <th className="px-3 py-2 text-right font-medium">Entry</th>
                  <th className="px-3 py-2 text-right font-medium">Mark</th>
                  <th className="px-3 py-2 text-right font-medium">Liq. Price</th>
                  <th className="px-3 py-2 text-right font-medium">Unrealized PnL</th>
                  <th className="px-4 py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141a26]">
                {activePositions.map((pos) => {
                  const sziDec = parseDecimal(pos.szi) ?? new Decimal(0);
                  const isLong = sziDec.gt(0);
                  const pnlDec = parseDecimal(pos.unrealizedPnl) ?? new Decimal(0);
                  const pnlPct = computeUnrealizedPnlPct(pos.unrealizedPnl, pos.marginUsed);
                  const markPx = contextsByCoin[pos.coin]?.markPx;
                  const szDec = byCoin[pos.coin]?.szDecimals ?? 4;
                  const pxDec = deriveChartPriceFormat(markPx ?? pos.entryPx, szDec).precision;

                  return (
                    <tr key={pos.coin} className="hover:bg-[#101520]">
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          onClick={() => setActiveCoin(pos.coin)}
                          className="font-semibold text-[#eef2f8] hover:text-emerald-300"
                        >
                          {pos.coin}-PERP
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`mr-1.5 font-semibold ${
                            isLong ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {isLong ? "LONG" : "SHORT"}
                        </span>
                        <span className="font-mono-num rounded bg-[#151c2b] px-1.5 py-0.5 text-[10px] text-[#9ca6b8]">
                          {pos.leverage.value}x {pos.leverage.type === "cross" ? "Cross" : "Iso"}
                        </span>
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right text-[#eef2f8]">
                        {formatDisplayNumber(sziDec.abs().toFixed(), Math.min(4, szDec))} {pos.coin}
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right text-[#cfd7e6]">
                        ${formatDisplayNumber(pos.entryPx, pxDec)}
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right text-[#cfd7e6]">
                        {markPx ? `$${formatDisplayNumber(markPx, pxDec)}` : "—"}
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right text-amber-300">
                        {pos.liquidationPx
                          ? `$${formatDisplayNumber(pos.liquidationPx, pxDec)}`
                          : "—"}
                      </td>
                      <td
                        className={`font-mono-num px-3 py-2 text-right font-medium ${
                          pnlDec.gte(0) ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {pnlDec.gte(0) ? "+" : ""}${pnlDec.toFixed(2)} ({pnlDec.gte(0) ? "+" : ""}
                        {pnlPct}%)
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          disabled={isReadOnlyMainnet || closingCoin === pos.coin}
                          title={
                            isReadOnlyMainnet
                              ? "Switch back to Testnet Trading to close positions"
                              : undefined
                          }
                          onClick={() => void handleClosePosition(pos.coin, pos.szi)}
                          className="rounded-md border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {closingCoin === pos.coin ? "Closing..." : "Close"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : tab === "orders" ? (
          openOrders.length === 0 ? (
            <div className="flex h-36 items-center justify-center text-xs text-[#6d7789]">
              No open orders.
            </div>
          ) : (
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="border-b border-[#161c28] text-[10px] uppercase tracking-wider text-[#657084]">
                <tr>
                  <th className="px-4 py-2 font-medium">Market</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Side</th>
                  <th className="px-3 py-2 text-right font-medium">Price / Trigger</th>
                  <th className="px-3 py-2 text-right font-medium">Size</th>
                  <th className="px-3 py-2 font-medium">Flags</th>
                  <th className="px-4 py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141a26]">
                {openOrders.map((order) => {
                  const szDec = byCoin[order.coin]?.szDecimals ?? 4;
                  const pxDec = deriveChartPriceFormat(
                    order.isTrigger ? order.triggerPx : order.limitPx,
                    szDec,
                  ).precision;
                  return (
                    <tr key={order.oid} className="hover:bg-[#101520]">
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          onClick={() => setActiveCoin(order.coin)}
                          className="font-semibold text-[#eef2f8] hover:text-emerald-300"
                        >
                          {order.coin}-PERP
                        </button>
                      </td>
                      <td className="px-3 py-2 text-[#cfd7e6]">{order.orderType}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`font-semibold ${
                            order.side === "B" ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {order.side === "B" ? "Buy" : "Sell"}
                        </span>
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right text-[#eef2f8]">
                        {order.isTrigger
                          ? `Trig $${formatDisplayNumber(order.triggerPx, pxDec)}`
                          : `$${formatDisplayNumber(order.limitPx, pxDec)}`}
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right text-[#cfd7e6]">
                        {order.sz} {order.coin}
                      </td>
                      <td className="px-3 py-2">
                        {order.reduceOnly ? (
                          <span className="rounded bg-[#1a2336] px-1.5 py-0.5 text-[10px] text-[#9ca6b8]">
                            Reduce-Only
                          </span>
                        ) : (
                          <span className="text-[#657084]">{order.tif ?? "—"}</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          disabled={isReadOnlyMainnet || cancelingOid === order.oid}
                          title={
                            isReadOnlyMainnet
                              ? "Switch back to Testnet Trading to cancel orders"
                              : undefined
                          }
                          onClick={() => void handleCancelOrder(order.coin, order.oid)}
                          className="rounded-md border border-[#2a344b] bg-[#141b29] px-2.5 py-1 text-[11px] font-medium text-[#cfd7e6] transition hover:border-rose-500/40 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {cancelingOid === order.oid ? "Canceling..." : "Cancel"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : fills.length === 0 ? (
          <div className="flex h-36 items-center justify-center text-xs text-[#6d7789]">
            No recent fills.
          </div>
        ) : (
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-b border-[#161c28] text-[10px] uppercase tracking-wider text-[#657084]">
              <tr>
                <th className="px-4 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Market</th>
                <th className="px-3 py-2 font-medium">Direction</th>
                <th className="px-3 py-2 text-right font-medium">Price</th>
                <th className="px-3 py-2 text-right font-medium">Size</th>
                <th className="px-3 py-2 text-right font-medium">Closed PnL</th>
                <th className="px-4 py-2 text-right font-medium">Fee</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#141a26]">
              {fills.map((fill) => {
                const pnlDec = parseDecimal(fill.closedPnl) ?? new Decimal(0);
                const szDec = byCoin[fill.coin]?.szDecimals ?? 4;
                const pxDec = deriveChartPriceFormat(fill.px, szDec).precision;
                return (
                  <tr key={`${String(fill.tid)}-${fill.hash}`} className="hover:bg-[#101520]">
                    <td
                      className="font-mono-num px-4 py-2 text-[#8a94a6]"
                      title={formatLocalDateTimeFull(fill.time) || undefined}
                    >
                      {formatLocalFillTime(fill.time)}
                    </td>
                    <td className="px-3 py-2 font-semibold text-[#eef2f8]">{fill.coin}-PERP</td>
                    <td className="px-3 py-2">
                      <span className={fill.side === "B" ? "text-emerald-400" : "text-rose-400"}>
                        {fill.dir}
                      </span>
                    </td>
                    <td className="font-mono-num px-3 py-2 text-right text-[#eef2f8]">
                      ${formatDisplayNumber(fill.px, pxDec)}
                    </td>
                    <td className="font-mono-num px-3 py-2 text-right text-[#cfd7e6]">
                      {fill.sz} {fill.coin}
                    </td>
                    <td
                      className={`font-mono-num px-3 py-2 text-right ${
                        pnlDec.isZero()
                          ? "text-[#7d8799]"
                          : pnlDec.gt(0)
                            ? "text-emerald-400"
                            : "text-rose-400"
                      }`}
                    >
                      {pnlDec.isZero() ? "—" : `${pnlDec.gt(0) ? "+" : ""}$${pnlDec.toFixed(2)}`}
                    </td>
                    <td className="font-mono-num px-4 py-2 text-right text-[#8a94a6]">
                      ${formatDisplayNumber(fill.fee, 4)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
