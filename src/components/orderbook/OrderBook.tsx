"use client";

import Decimal from "decimal.js";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  deriveChartPriceFormat,
  formatDisplayNumber,
  parsePositiveDecimal,
} from "@/lib/math/precision";
import { useMarketStore } from "@/stores/market-store";
import { useTicketStore } from "@/stores/ticket-store";

/** Hyperliquid `l2Book` returns up to 20 price levels per side. */
const MAX_VISIBLE_LEVELS = 20;
const MIN_VISIBLE_LEVELS = 10;
const DEFAULT_VISIBLE_LEVELS = 16;
const SPREAD_BAND_PX = 34;
const TARGET_ROW_HEIGHT_PX = 21;

interface EnrichedLevel {
  px: string;
  sz: string;
  total: string;
  depthPct: number;
}

function enrichLevels(
  levels: ReadonlyArray<{ px: string; sz: string }>,
  limit: number,
): EnrichedLevel[] {
  const sliced = levels.slice(0, limit);
  const totals: Decimal[] = [];
  let running = new Decimal(0);

  for (const level of sliced) {
    const sz = parsePositiveDecimal(level.sz) ?? new Decimal(0);
    running = running.plus(sz);
    totals.push(running);
  }

  const maxTotal = totals[totals.length - 1] ?? new Decimal(1);
  return sliced.map((level, idx) => {
    const total = totals[idx] ?? new Decimal(0);
    const depthPct = maxTotal.gt(0) ? total.div(maxTotal).mul(100).toNumber() : 0;
    return {
      px: level.px,
      sz: level.sz,
      total: total.toFixed(4, Decimal.ROUND_DOWN),
      depthPct,
    };
  });
}

/**
 * Compact, full-height L2 Orderbook subscribing strictly to the `l2Book` Zustand slice
 * so rapid book updates never re-render the chart, top bar, or order ticket.
 *
 * Uses a `ResizeObserver` plus flex-distributed rows (up to Hyperliquid's 20 levels per side)
 * so asks pack cleanly from the spread to the header and bids pack down to the bottom border
 * with zero dead vertical space across desktop viewports.
 */
export function OrderBook() {
  const activeCoin = useMarketStore((s) => s.activeCoin);
  const market = useMarketStore((s) => s.byCoin[s.activeCoin]);
  const l2Book = useMarketStore((s) => s.l2Book);
  const markPx = useMarketStore((s) => s.contextsByCoin[s.activeCoin]?.markPx);
  const fillLimitPriceFromBook = useTicketStore((s) => s.fillLimitPriceFromBook);

  const bookBodyRef = useRef<HTMLDivElement>(null);
  const [visibleLevels, setVisibleLevels] = useState(DEFAULT_VISIBLE_LEVELS);

  useEffect(() => {
    const container = bookBodyRef.current;
    if (!container) return;

    const updateLevelCount = (heightPx: number) => {
      const halfHeight = Math.max(0, (heightPx - SPREAD_BAND_PX) / 2);
      const nextCount = Math.min(
        MAX_VISIBLE_LEVELS,
        Math.max(MIN_VISIBLE_LEVELS, Math.floor(halfHeight / TARGET_ROW_HEIGHT_PX)),
      );
      setVisibleLevels((prev) => (prev === nextCount ? prev : nextCount));
    };

    updateLevelCount(container.clientHeight);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateLevelCount(entry.contentRect.height);
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, []);

  const { asks, bids, spreadText, sampleBookPx } = useMemo(() => {
    const rawBids = l2Book?.levels[0] ?? [];
    const rawAsks = l2Book?.levels[1] ?? [];

    const enrichedAsks = enrichLevels(rawAsks, visibleLevels).reverse();
    const enrichedBids = enrichLevels(rawBids, visibleLevels);

    const bestAsk = rawAsks[0] ? parsePositiveDecimal(rawAsks[0].px) : null;
    const bestBid = rawBids[0] ? parsePositiveDecimal(rawBids[0].px) : null;

    let spread = "—";
    if (bestAsk !== null && bestBid !== null && bestAsk.gt(bestBid)) {
      const diff = bestAsk.minus(bestBid);
      const mid = bestAsk.plus(bestBid).div(2);
      const bps = diff.div(mid).mul(10_000).toFixed(1);
      spread = `${bps} bps`;
    }

    return {
      asks: enrichedAsks,
      bids: enrichedBids,
      spreadText: spread,
      sampleBookPx: rawAsks[0]?.px ?? rawBids[0]?.px ?? undefined,
    };
  }, [l2Book, visibleLevels]);

  const szDecimals = market ? Math.min(4, market.szDecimals) : 3;
  const effectivePxDecimals = deriveChartPriceFormat(
    markPx ?? sampleBookPx,
    market?.szDecimals ?? 4,
  ).precision;

  return (
    <aside
      aria-label="L2 Orderbook"
      className="flex w-full shrink-0 flex-col border-t border-[#181f2e] bg-[#0b0e14] lg:w-64 lg:border-l lg:border-t-0"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-[#181f2e] px-3 py-2">
        <span className="text-xs font-semibold text-[#eef2f8]">Orderbook</span>
        <span className="text-[10px] text-[#6d7789]">Click price to fill</span>
      </div>

      <div className="grid shrink-0 grid-cols-3 border-b border-[#141a26] px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-[#657084]">
        <span>Price</span>
        <span className="text-right">Size ({activeCoin})</span>
        <span className="text-right">Total</span>
      </div>

      <div
        ref={bookBodyRef}
        className="flex min-h-[380px] flex-1 flex-col overflow-hidden lg:min-h-0"
      >
        {/* Asks fill cleanly from top header down to spread band */}
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-px overflow-hidden px-1 py-0.5">
          {asks.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[11px] text-[#657084]">
              Streaming asks...
            </div>
          ) : (
            asks.map((level) => (
              <button
                key={`ask-${level.px}`}
                type="button"
                onClick={() => fillLimitPriceFromBook(level.px)}
                className="group relative grid min-h-[19px] flex-1 grid-cols-3 items-center rounded-xs px-2 py-0.5 text-[11px] leading-tight transition hover:bg-[#171f30]"
              >
                <span
                  className="pointer-events-none absolute inset-y-0 right-0 bg-rose-500/12"
                  style={{ width: `${Math.min(100, level.depthPct)}%` }}
                />
                <span className="font-mono-num relative z-10 text-left text-rose-400 group-hover:text-rose-300">
                  {formatDisplayNumber(level.px, effectivePxDecimals)}
                </span>
                <span className="font-mono-num relative z-10 text-right text-[#cfd7e6]">
                  {formatDisplayNumber(level.sz, szDecimals)}
                </span>
                <span className="font-mono-num relative z-10 text-right text-[#7d8799]">
                  {formatDisplayNumber(level.total, szDecimals)}
                </span>
              </button>
            ))
          )}
        </div>

        {/* Spread & Mark Mid-Band */}
        <div className="shrink-0 border-y border-[#181f2e] bg-[#0e121a] px-3 py-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-mono-num font-semibold text-[#eef2f8]">
              {formatDisplayNumber(markPx, effectivePxDecimals)}
            </span>
            <span className="font-mono-num text-[11px] text-[#7d8799]">Spread {spreadText}</span>
          </div>
        </div>

        {/* Bids fill cleanly from spread band down to bottom border */}
        <div className="flex min-h-0 flex-1 flex-col justify-start gap-px overflow-hidden px-1 py-0.5">
          {bids.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[11px] text-[#657084]">
              Streaming bids...
            </div>
          ) : (
            bids.map((level) => (
              <button
                key={`bid-${level.px}`}
                type="button"
                onClick={() => fillLimitPriceFromBook(level.px)}
                className="group relative grid min-h-[19px] flex-1 grid-cols-3 items-center rounded-xs px-2 py-0.5 text-[11px] leading-tight transition hover:bg-[#171f30]"
              >
                <span
                  className="pointer-events-none absolute inset-y-0 right-0 bg-emerald-500/12"
                  style={{ width: `${Math.min(100, level.depthPct)}%` }}
                />
                <span className="font-mono-num relative z-10 text-left text-emerald-400 group-hover:text-emerald-300">
                  {formatDisplayNumber(level.px, effectivePxDecimals)}
                </span>
                <span className="font-mono-num relative z-10 text-right text-[#cfd7e6]">
                  {formatDisplayNumber(level.sz, szDecimals)}
                </span>
                <span className="font-mono-num relative z-10 text-right text-[#7d8799]">
                  {formatDisplayNumber(level.total, szDecimals)}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
