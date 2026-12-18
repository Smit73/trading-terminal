"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useActiveAccountView } from "@/hooks/useActiveAccountView";
import {
  computeInitialVisibleLogicalRange,
  getCandleSnapshotWindow,
} from "@/lib/hyperliquid/candles";
import { getInfoClient } from "@/lib/hyperliquid/clients";
import { getHyperliquidConfig } from "@/lib/hyperliquid/config";
import {
  CANDLE_INTERVALS,
  candleSnapshotSchema,
  type ValidatedCandle,
} from "@/lib/hyperliquid/schemas";
import { hyperliquidWsManager } from "@/lib/hyperliquid/ws-manager";
import {
  deriveChartPriceFormat,
  formatDisplayNumber,
  parseDecimal,
  parsePositiveDecimal,
} from "@/lib/math/precision";
import { useMarketStore } from "@/stores/market-store";

const SPARSE_BAR_THRESHOLD = 20;

function toChartCandle(candle: ValidatedCandle): CandlestickData<UTCTimestamp> | null {
  const o = parsePositiveDecimal(candle.o);
  const h = parsePositiveDecimal(candle.h);
  const l = parsePositiveDecimal(candle.l);
  const c = parsePositiveDecimal(candle.c);
  if (o === null || h === null || l === null || c === null) {
    return null;
  }
  return {
    time: Math.floor(candle.t / 1000) as UTCTimestamp,
    open: o.toNumber(),
    high: h.toNumber(),
    low: l.toNumber(),
    close: c.toNumber(),
  };
}

/**
 * Live TradingView Lightweight Charts v5 candlestick component with:
 * - Dynamic sub-penny tick precision derived from mark/close price and Hyperliquid's `6 - szDecimals` / 5-sig-fig rules.
 * - Interval-scaled `candleSnapshot` history (up to Hyperliquid's 5,000-candle cap) and crisp ~120-bar initial zoom.
 * - `AbortController` + monotonic request-ID race guards and deterministic `removePriceLine` cleanup.
 * - Clean empty/sparse liquidity guidance on low-activity Testnet markets.
 */
export function CandlestickChart() {
  const { isTestnet: isTestnetExecution } = getHyperliquidConfig();
  const activeCoin = useMarketStore((s) => s.activeCoin);
  const activeInterval = useMarketStore((s) => s.activeInterval);
  const marketDataSource = useMarketStore((s) => s.marketDataSource);
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);
  const isDemoMode = useMarketStore((s) => s.isDemoMode);
  const setActiveInterval = useMarketStore((s) => s.setActiveInterval);
  const setMarketDataSource = useMarketStore((s) => s.setMarketDataSource);
  const setDemoMode = useMarketStore((s) => s.setDemoMode);
  const activeMarket = useMarketStore((s) => s.byCoin[s.activeCoin]);
  const markPx = useMarketStore((s) => s.contextsByCoin[s.activeCoin]?.markPx);

  const { address: accountAddress, clearinghouseState, openOrders } = useActiveAccountView();

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const fetchRequestIdRef = useRef(0);

  const [isLoading, setIsLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [loadedBarCount, setLoadedBarCount] = useState<number | null>(null);
  const [lastCandleClose, setLastCandleClose] = useState<string | null>(null);
  const [hoverOhlc, setHoverOhlc] = useState<{
    o: string;
    h: string;
    l: string;
    c: string;
  } | null>(null);

  const priceFormat = useMemo(
    () => deriveChartPriceFormat(markPx ?? lastCandleClose, activeMarket?.szDecimals ?? 4),
    [markPx, lastCandleClose, activeMarket?.szDecimals],
  );

  const clearAllPriceLines = () => {
    const series = seriesRef.current;
    if (!series) {
      priceLinesRef.current = [];
      return;
    }
    for (const line of priceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // Ignore if series was recreated/disposed.
      }
    }
    priceLinesRef.current = [];
  };

  // Initialize Lightweight Charts v5 instance once on mount.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: "#0b0e14" },
        textColor: "#7d8799",
        fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#131926" },
        horzLines: { color: "#131926" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#2d3a54", labelBackgroundColor: "#1b2334" },
        horzLine: { color: "#2d3a54", labelBackgroundColor: "#1b2334" },
      },
      rightPriceScale: {
        borderColor: "#181f2e",
      },
      timeScale: {
        borderColor: "#181f2e",
        timeVisible: true,
        secondsVisible: false,
      },
      width: container.clientWidth,
      height: container.clientHeight,
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#10b981",
      downColor: "#f43f5e",
      borderVisible: false,
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
    });

    chartRef.current = chart;
    seriesRef.current = series;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverOhlc(null);
        return;
      }
      const dataPoint = param.seriesData.get(series) as CandlestickData<UTCTimestamp> | undefined;
      if (dataPoint && typeof dataPoint.open === "number") {
        setHoverOhlc({
          o: String(dataPoint.open),
          h: String(dataPoint.high),
          l: String(dataPoint.low),
          c: String(dataPoint.close),
        });
      }
    });

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width, height });
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      clearAllPriceLines();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // Dynamically update series priceFormat whenever coin precision or mark price updates.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    series.applyOptions({
      priceFormat: {
        type: "price",
        precision: priceFormat.precision,
        minMove: priceFormat.minMove,
      },
    });
  }, [priceFormat.precision, priceFormat.minMove]);

  // Fetch interval-scaled historical candles & stream live WS candles with coin/source guards.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    const requestId = ++fetchRequestIdRef.current;
    const abortController = new AbortController();

    // Clear stale candles, hover state, and price lines immediately on coin/timeframe/source switch.
    clearAllPriceLines();
    series.setData([]);
    setHoverOhlc(null);
    setChartError(null);
    setLoadedBarCount(null);
    setLastCandleClose(null);
    setIsLoading(true);

    // Apply immediate tick precision from current Zustand state before new bars arrive.
    const initialStore = useMarketStore.getState();
    const initialFormat = deriveChartPriceFormat(
      initialStore.contextsByCoin[activeCoin]?.markPx,
      initialStore.byCoin[activeCoin]?.szDecimals ?? 4,
    );
    series.applyOptions({
      priceFormat: {
        type: "price",
        precision: initialFormat.precision,
        minMove: initialFormat.minMove,
      },
    });

    const { startTime, endTime } = getCandleSnapshotWindow(activeInterval, Date.now());

    async function loadAndStream() {
      try {
        const info = getInfoClient(marketDataSource);
        const rawSnapshot = await info.candleSnapshot(
          {
            coin: activeCoin,
            interval: activeInterval,
            startTime,
            endTime,
          },
          abortController.signal,
        );

        // Guard against stale async completion after another coin/timeframe/source switch.
        if (abortController.signal.aborted || requestId !== fetchRequestIdRef.current) {
          return;
        }

        const parsed = candleSnapshotSchema.safeParse(rawSnapshot);
        if (!parsed.success) {
          setChartError("Unexpected candlestick snapshot format from Hyperliquid.");
          setIsLoading(false);
          return;
        }

        const bars: CandlestickData<UTCTimestamp>[] = [];
        for (const item of parsed.data) {
          const bar = toChartCandle(item);
          if (bar !== null) {
            bars.push(bar);
          }
        }
        bars.sort((a, b) => Number(a.time) - Number(b.time));

        const latestCloseStr =
          parsed.data.length > 0 ? (parsed.data[parsed.data.length - 1]?.c ?? null) : null;
        setLastCandleClose(latestCloseStr);

        // Re-apply exact sub-penny precision using latest markPx or bar close BEFORE setData.
        const latestStore = useMarketStore.getState();
        const resolvedFormat = deriveChartPriceFormat(
          latestStore.contextsByCoin[activeCoin]?.markPx ?? latestCloseStr,
          latestStore.byCoin[activeCoin]?.szDecimals ?? 4,
        );
        seriesRef.current?.applyOptions({
          priceFormat: {
            type: "price",
            precision: resolvedFormat.precision,
            minMove: resolvedFormat.minMove,
          },
        });

        seriesRef.current?.setData(bars);
        setLoadedBarCount(bars.length);

        const logicalRange = computeInitialVisibleLogicalRange(bars.length);
        if (logicalRange !== null) {
          chartRef.current?.timeScale().setVisibleLogicalRange(logicalRange);
        }

        setIsLoading(false);

        await hyperliquidWsManager.subscribeCandles(
          activeCoin,
          activeInterval,
          marketDataSource,
          (liveCandle) => {
            if (abortController.signal.aborted || requestId !== fetchRequestIdRef.current) {
              return;
            }
            const bar = toChartCandle(liveCandle);
            if (bar !== null) {
              seriesRef.current?.update(bar);
              setLoadedBarCount((prev) => (prev === null || prev === 0 ? 1 : prev));
            }
          },
        );
      } catch (err: unknown) {
        if (abortController.signal.aborted || requestId !== fetchRequestIdRef.current) {
          return;
        }
        setChartError(err instanceof Error ? err.message : "Failed to load candlestick feed.");
        setIsLoading(false);
      }
    }

    void loadAndStream();

    return () => {
      abortController.abort();
      clearAllPriceLines();
      void hyperliquidWsManager.unsubscribeCandles();
    };
  }, [activeCoin, activeInterval, marketDataSource]);

  // Deterministically synchronize Entry, Liquidation, and Open Order price lines.
  // Explicitly clears all active lines immediately on coin, timeframe, account, or Demo Mode toggle.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    clearAllPriceLines();

    if (!accountAddress || isReadOnlyMainnet) {
      return;
    }

    const nextLines: IPriceLine[] = [];

    // 1. Entry & Liquidation lines from clearinghouseState
    const positionWrapper = clearinghouseState?.assetPositions.find(
      (p) => p.position.coin === activeCoin,
    );
    const position = positionWrapper?.position;
    const szi = position ? parseDecimal(position.szi) : null;

    if (position && szi !== null && !szi.isZero()) {
      const entryDec = parsePositiveDecimal(position.entryPx);
      if (entryDec !== null) {
        const isLong = szi.gt(0);
        nextLines.push(
          series.createPriceLine({
            price: entryDec.toNumber(),
            color: isLong ? "#10b981" : "#f43f5e",
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: `${isLong ? "LONG" : "SHORT"} ENTRY`,
          }),
        );
      }

      if (position.liquidationPx !== null) {
        const liqDec = parsePositiveDecimal(position.liquidationPx);
        if (liqDec !== null) {
          nextLines.push(
            series.createPriceLine({
              price: liqDec.toNumber(),
              color: "#f59e0b",
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: "LIQ",
            }),
          );
        }
      }
    }

    // 2. Active Limit & Trigger (TP/SL) lines from frontendOpenOrders
    const coinOrders = openOrders.filter((o) => o.coin === activeCoin);
    for (const order of coinOrders) {
      const rawPx = order.isTrigger ? order.triggerPx : order.limitPx;
      const pxDec = parsePositiveDecimal(rawPx);
      if (pxDec === null) continue;

      const isTp = order.orderType.toLowerCase().includes("take profit");
      const isSl = order.orderType.toLowerCase().includes("stop");

      const color = isTp
        ? "#34d399"
        : isSl
          ? "#fb7185"
          : order.side === "B"
            ? "#38bdf8"
            : "#c084fc";

      const title = isTp
        ? `TP ${order.sz}`
        : isSl
          ? `SL ${order.sz}`
          : `${order.side === "B" ? "BUY" : "SELL"} ${order.sz}`;

      nextLines.push(
        series.createPriceLine({
          price: pxDec.toNumber(),
          color,
          lineWidth: 1,
          lineStyle: order.isTrigger ? LineStyle.Dotted : LineStyle.LargeDashed,
          axisLabelVisible: true,
          title,
        }),
      );
    }

    priceLinesRef.current = nextLines;

    return () => {
      clearAllPriceLines();
    };
  }, [
    accountAddress,
    activeCoin,
    activeInterval,
    clearinghouseState,
    openOrders,
    isReadOnlyMainnet,
    isDemoMode,
  ]);

  const showEmptyOverlay = !isLoading && !chartError && loadedBarCount === 0;
  const showSparseNote =
    !isLoading &&
    !chartError &&
    loadedBarCount !== null &&
    loadedBarCount > 0 &&
    loadedBarCount < SPARSE_BAR_THRESHOLD &&
    marketDataSource === "testnet";

  return (
    <section className="flex min-h-[380px] min-w-0 flex-1 flex-col overflow-hidden bg-[#0b0e14]">
      {/* Chart Header: Timeframe Selector + OHLC Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#181f2e] px-3 py-1.5">
        <div className="flex items-center gap-1" role="tablist" aria-label="Chart timeframes">
          {CANDLE_INTERVALS.map((interval) => (
            <button
              key={interval}
              type="button"
              role="tab"
              aria-selected={activeInterval === interval}
              onClick={() => setActiveInterval(interval)}
              className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                activeInterval === interval
                  ? "bg-[#1a2336] text-[#eef2f8]"
                  : "text-[#7d8799] hover:bg-[#131926] hover:text-[#cfd7e6]"
              }`}
            >
              {interval}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          {hoverOhlc ? (
            <div className="font-mono-num flex items-center gap-2.5 text-[#8a94a6]">
              <span>
                O{" "}
                <strong className="font-medium text-[#eef2f8]">
                  {formatDisplayNumber(hoverOhlc.o, priceFormat.precision)}
                </strong>
              </span>
              <span>
                H{" "}
                <strong className="font-medium text-emerald-400">
                  {formatDisplayNumber(hoverOhlc.h, priceFormat.precision)}
                </strong>
              </span>
              <span>
                L{" "}
                <strong className="font-medium text-rose-400">
                  {formatDisplayNumber(hoverOhlc.l, priceFormat.precision)}
                </strong>
              </span>
              <span>
                C{" "}
                <strong className="font-medium text-[#eef2f8]">
                  {formatDisplayNumber(hoverOhlc.c, priceFormat.precision)}
                </strong>
              </span>
            </div>
          ) : (
            <span className="text-[#657084]">
              {activeCoin}-PERP ·{" "}
              {isDemoMode
                ? "Paper Demo · Live Mainnet"
                : isReadOnlyMainnet
                  ? "Mainnet Data (View Only)"
                  : "Live Candles"}
            </span>
          )}
        </div>
      </div>

      {/* Chart Canvas Container (absolute inset prevents canvas intrinsic width from blocking flex shrink) */}
      <div className="relative min-h-[340px] min-w-0 flex-1 overflow-hidden">
        <div ref={containerRef} className="absolute inset-0" />

        {isLoading ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0b0e14]/70 text-xs text-[#7d8799]">
            Loading {activeCoin}-PERP ({activeInterval}) candles...
          </div>
        ) : null}

        {showEmptyOverlay ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#0b0e14]/80 px-6 text-center">
            <p className="text-xs font-medium text-[#cfd7e6]">
              No recent trades for {activeCoin}-PERP ({activeInterval}) on{" "}
              {marketDataSource === "testnet" ? "Hyperliquid Testnet" : "Hyperliquid"}.
            </p>
            <p className="max-w-sm text-[11px] text-[#7d8799]">
              Low-liquidity Testnet tickers can have sparse or empty candle windows on shorter
              timeframes.
            </p>
            {isTestnetExecution && marketDataSource === "testnet" ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setDemoMode(true)}
                  className="rounded-lg border border-violet-400/45 bg-violet-500/15 px-3 py-1.5 text-[11px] font-semibold text-violet-200 transition hover:bg-violet-500/25"
                >
                  Try Demo Mode ($10,000 paper)
                </button>
                <button
                  type="button"
                  onClick={() => setMarketDataSource("mainnet")}
                  className="rounded-lg border border-sky-500/40 bg-sky-500/12 px-3 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
                >
                  Switch to Mainnet Data (View Only)
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {showSparseNote ? (
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-md border border-amber-500/30 bg-[#12100b]/90 px-2.5 py-1 text-[11px] text-amber-200">
            <span>
              Sparse Testnet liquidity ({loadedBarCount}{" "}
              {loadedBarCount === 1 ? "candle" : "candles"})
            </span>
            {isTestnetExecution ? (
              <button
                type="button"
                onClick={() => setMarketDataSource("mainnet")}
                className="font-semibold text-sky-300 underline decoration-sky-400/50 underline-offset-2 hover:text-sky-200"
              >
                View Mainnet Data
              </button>
            ) : null}
          </div>
        ) : null}

        {chartError ? (
          <div className="absolute inset-x-4 top-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {chartError}
          </div>
        ) : null}
      </div>
    </section>
  );
}
