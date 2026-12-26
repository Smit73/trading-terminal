"use client";

import Decimal from "decimal.js";
import Image from "next/image";
import { useState } from "react";
import { useConnection, useDisconnect } from "wagmi";
import brandIcon from "@/app/icon.png";
import { ColumnsIcon, ZapIcon } from "@/components/icons/Icons";
import { WalletModal } from "@/components/wallet/WalletModal";
import { getHyperliquidConfig } from "@/lib/hyperliquid/config";
import {
  deriveChartPriceFormat,
  formatDisplayNumber,
  parseDecimal,
  parsePositiveDecimal,
} from "@/lib/math/precision";
import { sessionAgentManager } from "@/lib/wallet/session-agent";
import { useDemoStore } from "@/stores/demo-store";
import { useMarketStore } from "@/stores/market-store";
import { useSessionStore } from "@/stores/session-store";
import { useTicketStore } from "@/stores/ticket-store";
import { MarketSelector } from "./MarketSelector";

function truncateAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function formatCompactUsd(raw: string | undefined): string {
  if (!raw) return "—";
  const dec = parsePositiveDecimal(raw);
  if (dec === null) return "$0";
  if (dec.gte(1_000_000_000)) return `$${dec.div(1_000_000_000).toFixed(2)}B`;
  if (dec.gte(1_000_000)) return `$${dec.div(1_000_000).toFixed(2)}M`;
  if (dec.gte(1_000)) return `$${dec.div(1_000).toFixed(1)}K`;
  return `$${dec.toFixed(0)}`;
}

/**
 * Minimalist dark terminal top bar featuring dynamic core perp Market Selector, live
 * mark/24h/funding/volume stats, Testnet / Mainnet View-Only / Paper Demo ($10,000) controls,
 * OrderBook toggle, 1-Click Session pill, and custom EIP-6963 Wallet Connect controls.
 */
export function TopBar() {
  const { isTestnet } = getHyperliquidConfig();
  const { address, isConnected } = useConnection();
  const { mutate: disconnect } = useDisconnect();

  const activeCoin = useMarketStore((s) => s.activeCoin);
  const marketDataSource = useMarketStore((s) => s.marketDataSource);
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);
  const isDemoMode = useMarketStore((s) => s.isDemoMode);
  const setMarketDataSource = useMarketStore((s) => s.setMarketDataSource);
  const setDemoMode = useMarketStore((s) => s.setDemoMode);
  const market = useMarketStore((s) => s.byCoin[s.activeCoin]);
  const ctx = useMarketStore((s) => s.contextsByCoin[s.activeCoin]);
  const wsStatus = useMarketStore((s) => s.wsStatus);
  const showOrderBook = useMarketStore((s) => s.showOrderBook);
  const toggleOrderBook = useMarketStore((s) => s.toggleOrderBook);

  const activeSession = useSessionStore((s) => s.activeSession);
  const resetPaperAccount = useDemoStore((s) => s.resetPaperAccount);
  const pushAlert = useTicketStore((s) => s.pushAlert);

  const [walletModalOpen, setWalletModalOpen] = useState(false);

  const markDec = ctx?.markPx ? parsePositiveDecimal(ctx.markPx) : null;
  const prevDec = ctx?.prevDayPx ? parsePositiveDecimal(ctx.prevDayPx) : null;
  const change24h =
    markDec !== null && prevDec !== null ? markDec.minus(prevDec).div(prevDec).mul(100) : null;

  const fundingDec = ctx?.funding ? parseDecimal(ctx.funding) : null;
  const fundingPct = fundingDec !== null ? fundingDec.mul(100) : null;

  const markDisplayDecimals = deriveChartPriceFormat(
    ctx?.markPx,
    market?.szDecimals ?? 4,
  ).precision;

  const oiUsd =
    markDec !== null && ctx?.openInterest
      ? (() => {
          const oiBase = parsePositiveDecimal(ctx.openInterest);
          return oiBase ? oiBase.mul(markDec).toFixed(0) : undefined;
        })()
      : undefined;

  const handleOpenAgentApproval = () => {
    if (!address || isDemoMode) return;
    const prepared = sessionAgentManager.preparePendingSession(address);
    useSessionStore.getState().setPendingSession(prepared);
  };

  const handleEndSession = () => {
    sessionAgentManager.wipeAll();
    useSessionStore.getState().clearSessionState();
  };

  const handleDisconnect = () => {
    sessionAgentManager.wipeAll();
    useSessionStore.getState().clearSessionState();
    disconnect();
  };

  const handleResetPaperBalance = () => {
    resetPaperAccount();
    pushAlert("info", "Paper Demo balance reset to $10,000.00 (all positions & orders cleared).");
  };

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#181f2e] bg-[#0b0e14] px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Brand + Active Mode Badge */}
          <div className="flex items-center gap-2 pr-0.5">
            <Image
              src={brandIcon}
              alt="Trading Terminal logo"
              width={24}
              height={24}
              priority
              className="h-6 w-6 rounded-md border border-[#1f2738] object-cover"
            />
            <span className="text-sm font-semibold tracking-tight text-[#eef2f8]">
              Trading Terminal
            </span>
            {isDemoMode ? (
              <span className="rounded border border-violet-400/50 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-violet-200">
                PAPER DEMO
              </span>
            ) : isReadOnlyMainnet ? (
              <span className="rounded border border-sky-500/45 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-sky-300">
                MAINNET DATA · VIEW ONLY
              </span>
            ) : (
              <span
                className={
                  isTestnet
                    ? "rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-amber-300"
                    : "rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-rose-300"
                }
              >
                {isTestnet ? "TESTNET" : "MAINNET"}
              </span>
            )}
          </div>

          {/* Network & 1-Click Paper Demo Mode Switcher */}
          <div
            className="flex items-center rounded-lg border border-[#1d2536] bg-[#0e121b] p-0.5 text-[11px]"
            role="group"
            aria-label="Trading and market data mode"
          >
            {isTestnet ? (
              <>
                <button
                  type="button"
                  aria-pressed={!isDemoMode && marketDataSource === "testnet"}
                  onClick={() => setMarketDataSource("testnet")}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    !isDemoMode && marketDataSource === "testnet"
                      ? "bg-amber-500/15 text-amber-300"
                      : "text-[#7d8799] hover:text-[#cfd7e6]"
                  }`}
                >
                  Testnet
                </button>
                <button
                  type="button"
                  aria-pressed={!isDemoMode && marketDataSource === "mainnet"}
                  onClick={() => setMarketDataSource("mainnet")}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    !isDemoMode && marketDataSource === "mainnet"
                      ? "bg-sky-500/20 text-sky-300"
                      : "text-[#7d8799] hover:text-[#cfd7e6]"
                  }`}
                >
                  Mainnet (View)
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-pressed={!isDemoMode}
                onClick={() => setDemoMode(false)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  !isDemoMode
                    ? "bg-rose-500/15 text-rose-300"
                    : "text-[#7d8799] hover:text-[#cfd7e6]"
                }`}
              >
                Mainnet Live
              </button>
            )}
            <button
              type="button"
              aria-pressed={isDemoMode}
              onClick={() => setDemoMode(!isDemoMode)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                isDemoMode
                  ? "bg-violet-500/25 text-violet-200"
                  : "text-violet-300/80 hover:bg-violet-500/10 hover:text-violet-200"
              }`}
              title="1-click client-side $10,000 paper trading against live Mainnet feeds (zero wallet required)"
            >
              Demo Mode ($10,000 paper)
            </button>
          </div>

          <MarketSelector />

          {/* Live Market Stats Strip */}
          <div className="hidden items-center gap-4 border-l border-[#181f2e] pl-3.5 md:flex">
            <div className="flex flex-col">
              <span className="text-[10px] text-[#6d7789]">Mark</span>
              <span className="font-mono-num text-sm font-semibold text-[#eef2f8]">
                {formatDisplayNumber(ctx?.markPx, markDisplayDecimals)}
              </span>
            </div>

            <div className="flex flex-col">
              <span className="text-[10px] text-[#6d7789]">24h Change</span>
              <span
                className={`font-mono-num text-xs font-medium ${
                  change24h === null
                    ? "text-[#6d7789]"
                    : change24h.gte(0)
                      ? "text-emerald-400"
                      : "text-rose-400"
                }`}
              >
                {change24h === null
                  ? "—"
                  : `${change24h.gte(0) ? "+" : ""}${change24h.toFixed(2, Decimal.ROUND_HALF_UP)}%`}
              </span>
            </div>

            <div className="flex flex-col">
              <span className="text-[10px] text-[#6d7789]">Funding / 1h</span>
              <span
                className={`font-mono-num text-xs font-medium ${
                  fundingPct === null
                    ? "text-[#6d7789]"
                    : fundingPct.gte(0)
                      ? "text-emerald-400"
                      : "text-rose-400"
                }`}
                title={
                  fundingPct !== null
                    ? `Annualized: ${fundingPct.mul(24 * 365).toFixed(2)}%`
                    : undefined
                }
              >
                {fundingPct === null
                  ? "—"
                  : `${fundingPct.gte(0) ? "+" : ""}${fundingPct.toFixed(4)}%`}
              </span>
            </div>

            <div className="hidden flex-col xl:flex">
              <span className="text-[10px] text-[#6d7789]">24h Volume</span>
              <span className="font-mono-num text-xs text-[#cfd7e6]">
                {formatCompactUsd(ctx?.dayNtlVlm)}
              </span>
            </div>

            <div className="hidden flex-col 2xl:flex">
              <span className="text-[10px] text-[#6d7789]">Open Interest</span>
              <span className="font-mono-num text-xs text-[#cfd7e6]">
                {formatCompactUsd(oiUsd)}
              </span>
            </div>
          </div>
        </div>

        {/* Right Controls: WS Health, Book Toggle, Demo Reset OR Wallet Controls */}
        <div className="flex items-center gap-2">
          <div
            className="hidden items-center gap-1.5 rounded-md border border-[#181f2e] bg-[#0e121b] px-2 py-1 text-[11px] text-[#8a94a6] sm:flex"
            title={`Hyperliquid ${isDemoMode ? "Mainnet Live Feed (Paper Demo)" : marketDataSource === "mainnet" ? "Mainnet (View Only)" : "Testnet"} WebSocket (${activeCoin})`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsStatus === "connected"
                  ? "bg-emerald-400"
                  : wsStatus === "error"
                    ? "bg-rose-400"
                    : "bg-amber-400"
              }`}
            />
            <span className="capitalize">{wsStatus}</span>
          </div>

          <button
            type="button"
            onClick={toggleOrderBook}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showOrderBook
                ? "border-[#2a344b] bg-[#141b29] text-[#eef2f8]"
                : "border-[#1a2130] bg-[#0d1118] text-[#7d8799] hover:text-[#eef2f8]"
            }`}
            title="Toggle L2 Orderbook panel"
          >
            <ColumnsIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Book</span>
          </button>

          {isDemoMode ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleResetPaperBalance}
                className="rounded-lg border border-violet-400/40 bg-violet-500/15 px-2.5 py-1.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25"
              >
                Reset $10,000 Balance
              </button>
            </div>
          ) : isConnected && address ? (
            <>
              {activeSession ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-300">
                  <ZapIcon className="h-3.5 w-3.5" />
                  <span className="font-mono-num hidden sm:inline">
                    1-Click ({truncateAddress(activeSession.agentAddress)})
                  </span>
                  <button
                    type="button"
                    onClick={handleEndSession}
                    className="ml-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-500/30"
                  >
                    End
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleOpenAgentApproval}
                  className="flex items-center gap-1.5 rounded-lg border border-[#243047] bg-[#111724] px-2.5 py-1.5 text-xs font-medium text-[#cfd7e6] transition hover:border-emerald-500/40 hover:text-emerald-300"
                >
                  <ZapIcon className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="hidden sm:inline">Enable 1-Click</span>
                </button>
              )}

              <div className="flex items-center gap-1 rounded-lg border border-[#1f2738] bg-[#111622] p-0.5">
                <span className="font-mono-num px-2 py-1 text-xs font-medium text-[#eef2f8]">
                  {truncateAddress(address)}
                </span>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-[#8a94a6] transition hover:bg-[#1b2233] hover:text-rose-300"
                >
                  Disconnect
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setWalletModalOpen(true)}
              className="rounded-lg bg-[#eef2f8] px-3.5 py-1.5 text-xs font-semibold text-[#080a0f] transition hover:bg-white"
            >
              Connect Wallet
            </button>
          )}
        </div>
      </header>

      <WalletModal open={walletModalOpen} onClose={() => setWalletModalOpen(false)} />
    </>
  );
}
