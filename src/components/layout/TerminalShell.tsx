"use client";

import { useEffect } from "react";
import { AccountDrawer } from "@/components/account/AccountDrawer";
import { CandlestickChart } from "@/components/chart/CandlestickChart";
import { AlertTriangleIcon, CloseIcon } from "@/components/icons/Icons";
import { OrderBook } from "@/components/orderbook/OrderBook";
import { OrderTicket } from "@/components/ticket/OrderTicket";
import { TopBar } from "@/components/topbar/TopBar";
import { AgentApprovalModal } from "@/components/wallet/AgentApprovalModal";
import { useMarketStore } from "@/stores/market-store";
import { useTicketStore } from "@/stores/ticket-store";

/**
 * Floating dismissible notification stack; non-persistent notices auto-dismiss after 6s,
 * while critical safety warnings (such as unprotected `normalTpsl` partial fills) persist
 * until explicitly acknowledged by the trader.
 */
function AlertOverlay() {
  const alerts = useTicketStore((s) => s.alerts);
  const dismissAlert = useTicketStore((s) => s.dismissAlert);

  useEffect(() => {
    const timers: number[] = [];
    for (const alert of alerts) {
      if (!alert.persistent) {
        const remaining = Math.max(1000, 6000 - (Date.now() - alert.createdAtMs));
        timers.push(
          window.setTimeout(() => {
            dismissAlert(alert.id);
          }, remaining),
        );
      }
    }
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [alerts, dismissAlert]);

  if (alerts.length === 0) {
    return null;
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      {alerts.map((alert) => {
        const styles =
          alert.severity === "danger"
            ? "border-rose-500/50 bg-[#1a0b10] text-rose-200"
            : alert.severity === "warning"
              ? "border-amber-500/50 bg-[#1a1409] text-amber-200"
              : alert.severity === "success"
                ? "border-emerald-500/40 bg-[#091712] text-emerald-200"
                : "border-[#2a344b] bg-[#101521] text-[#d9e1f0]";

        return (
          <div
            key={alert.id}
            role={alert.severity === "danger" ? "alert" : "status"}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs shadow-2xl ${styles}`}
          >
            {alert.severity === "danger" || alert.severity === "warning" ? (
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            ) : null}
            <p className="flex-1 leading-relaxed">{alert.message}</p>
            <button
              type="button"
              onClick={() => dismissAlert(alert.id)}
              className="rounded p-0.5 opacity-70 transition hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Single-screen minimalist dark trading terminal composing TopBar, CandlestickChart,
 * toggleable L2 OrderBook, streamlined OrderTicket, and Bottom AccountDrawer.
 */
export function TerminalShell() {
  const showOrderBook = useMarketStore((s) => s.showOrderBook);
  const universeError = useMarketStore((s) => s.universeError);

  return (
    <div className="flex min-h-screen flex-col bg-[#080a0f] text-[#eef2f8]">
      <TopBar />

      {universeError ? (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
          {universeError}
        </div>
      ) : null}

      <main className="flex min-w-0 flex-1 flex-col overflow-x-hidden lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden lg:flex-row">
            <CandlestickChart />
            {showOrderBook ? <OrderBook /> : null}
          </div>
          <AccountDrawer />
        </div>

        <OrderTicket />
      </main>

      <AgentApprovalModal />
      <AlertOverlay />
    </div>
  );
}
