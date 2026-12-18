"use client";

import type Decimal from "decimal.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDownIcon, SearchIcon } from "@/components/icons/Icons";
import { filterCorePerpMarkets } from "@/lib/hyperliquid/universe";
import {
  deriveChartPriceFormat,
  formatDisplayNumber,
  parsePositiveDecimal,
} from "@/lib/math/precision";
import { useMarketStore } from "@/stores/market-store";

function compute24hChangePct(
  markPx: string | undefined,
  prevDayPx: string | undefined,
): Decimal | null {
  if (!markPx || !prevDayPx) return null;
  const mark = parsePositiveDecimal(markPx);
  const prev = parsePositiveDecimal(prevDayPx);
  if (mark === null || prev === null) return null;
  return mark.minus(prev).div(prev).mul(100);
}

/**
 * Interactive Market Selector pinning BTC-PERP, ETH-PERP, and SOL-PERP at the top while
 * allowing instant search across all active core Hyperliquid perpetual markets.
 */
export function MarketSelector() {
  const markets = useMarketStore((s) => s.markets);
  const contextsByCoin = useMarketStore((s) => s.contextsByCoin);
  const activeCoin = useMarketStore((s) => s.activeCoin);
  const setActiveCoin = useMarketStore((s) => s.setActiveCoin);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterCorePerpMarkets(markets, query), [markets, query]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();

    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const activeMarket = markets.find((m) => m.coin === activeCoin);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center gap-2 rounded-lg border border-[#1f2738] bg-[#111622] px-3 py-1.5 text-sm font-semibold text-[#eef2f8] transition hover:border-[#2e3a54] hover:bg-[#151b2a]"
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <span>{activeMarket?.displaySymbol ?? `${activeCoin}-PERP`}</span>
        {activeMarket?.onlyIsolated ? (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
            ISO
          </span>
        ) : null}
        <ChevronDownIcon className="h-3.5 w-3.5 text-[#7d8799]" />
      </button>

      {open ? (
        <div
          className="absolute left-0 top-full z-40 mt-1.5 w-80 overflow-hidden rounded-xl border border-[#1f2738] bg-[#0d1118] shadow-2xl"
          role="listbox"
        >
          <div className="flex items-center gap-2 border-b border-[#1a2130] px-3 py-2">
            <SearchIcon className="h-3.5 w-3.5 text-[#6d7789]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search core perps (BTC, ETH, SOL...)"
              className="w-full bg-transparent text-xs text-[#eef2f8] placeholder-[#657084] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-[#161c28] px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-[#657084]">
            <span>Market</span>
            <span className="text-right">Mark</span>
            <span className="w-14 text-right">24h</span>
          </div>

          <div className="max-h-72 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-[#6d7789]">
                No matching core perpetual markets.
              </div>
            ) : (
              filtered.map((market) => {
                const ctx = contextsByCoin[market.coin];
                const change = compute24hChangePct(ctx?.markPx, ctx?.prevDayPx);
                const markDecimals = deriveChartPriceFormat(
                  ctx?.markPx,
                  market.szDecimals,
                ).precision;
                const isSelected = market.coin === activeCoin;
                const displayMark = formatDisplayNumber(ctx?.markPx, markDecimals);

                return (
                  <button
                    key={market.coin}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setActiveCoin(market.coin);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={`grid w-full grid-cols-[1fr_auto_auto] items-center gap-3 px-3 py-2 text-left text-xs transition ${
                      isSelected
                        ? "bg-[#172033] text-[#eef2f8]"
                        : "text-[#cfd7e6] hover:bg-[#131926]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">{market.displaySymbol}</span>
                      <span className="text-[10px] text-[#6d7789]">{market.maxLeverage}x</span>
                      {market.onlyIsolated ? (
                        <span className="rounded bg-amber-500/15 px-1 text-[9px] text-amber-300">
                          ISO
                        </span>
                      ) : null}
                    </div>
                    <span className="font-mono-num text-right text-[#eef2f8]">{displayMark}</span>
                    <span
                      className={`font-mono-num w-14 text-right ${
                        change === null
                          ? "text-[#6d7789]"
                          : change.gte(0)
                            ? "text-emerald-400"
                            : "text-rose-400"
                      }`}
                    >
                      {change === null ? "—" : `${change.gte(0) ? "+" : ""}${change.toFixed(2)}%`}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
