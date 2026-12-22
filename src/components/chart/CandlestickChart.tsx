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
  type TickMarkType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useActiveAccountView } from "@/hooks/useActiveAccountView";
import {
  canApplyLiveCandleUpdate,
  computeInitialVisibleLogicalRange,
  getCandleSnapshotWindow,
  mergeBufferedLiveCandles,
  normalizeSnapshotCandles,
  toChartCandle,
} from "@/lib/hyperliquid/candles";
import { getInfoClient } from "@/lib/hyperliquid/clients";
import { getHyperliquidConfig } from "@/lib/hyperliquid/config";
import {
  CANDLE_INTERVALS,
  candleSnapshotSchema,
  type ValidatedCandle,
} from "@/lib/hyperliquid/schemas";
import {
  formatLocalChartTooltipTime,
  formatLocalTickMark,
  getLocalTimeZoneLabel,
} from "@/lib/hyperliquid/time";
import { hyperliquidWsManager } from "@/lib/hyperliquid/ws-manager";
import {
  deriveChartPriceFormat,
  formatDisplayNumber,
  parseDecimal,
  parsePositiveDecimal,
} from "@/lib/math/precision";
import { useMarketStore } from "@/stores/market-store";

const SPARSE_BAR_THRESHOLD = 20;
const MAX_BUFFERED_LIVE_TICKS = 64;

const subscribeNoop = () => () => undefined;
const getServerTzLabel = () => "";
let cachedClientTzLabel: string | null = null;
const getClientTzLabel = (): string => {
  if (cachedClientTzLabel === null) {
    cachedClientTzLabel = getLocalTimeZoneLabel();
  }
  return cachedClientTzLabel;
};

interface FeedSnapshotState {
  key: string;
  error: string | null;
  loadedBarCount: number | null;
  lastCandleClose: string | null;
}

interface HoverOhlcState {
  key: string;
  time: string;
  o: string;
  h: string;
  l: string;
  c: string;
}

/**
 * Live TradingView Lightweight Charts v5 candlestick component with:
 * - Dynamic sub-penny tick precision derived from mark/close price and Hyperliquid's `6 - szDecimals` / 5-sig-fig rules.
 * - Interval-scaled `candleSnapshot` history (up to Hyperliquid's 5,000-candle cap) and crisp ~120-bar initial zoom.
 * - Universe-ready gating, `AbortController` + monotonic request-ID race guards, live-tick buffering until `setData`
 *   commits, out-of-order `series.update()` protection, and right-scale `autoScale` reset across coin/mode switches.
 * - Browser-local timezone display via `Intl.DateTimeFormat` while preserving true UTC seconds on all raw bars.
 */
export function CandlestickChart() {
  const { isTestnet: isTestnetExecution } = getHyperliquidConfig();
  const activeCoin = useMarketStore((s) => s.activeCoin);
  const activeInterval = useMarketStore((s) => s.activeInterval);
  const marketDataSource = useMarketStore((s) => s.marketDataSource);
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);
  const isDemoMode = useMarketStore((s) => s.isDemoMode);
  const universeLoaded = useMarketStore((s) => s.universeLoaded);
  const universeError = useMarketStore((s) => s.universeError);
  const chartSelectionEpoch = useMarketStore((s) => s.chartSelectionEpoch);
  const hasActiveMarket = useMarketStore((s) => Boolean(s.byCoin[s.activeCoin]));
  const setActiveInterval = useMarketStore((s) => s.setActiveInterval);
  const setMarketDataSource = useMarketStore((s) => s.setMarketDataSource);
  const setDemoMode = useMarketStore((s) => s.setDemoMode);
  const requestUniverseReload = useMarketStore((s) => s.requestUniverseReload);
  const activeMarket = useMarketStore((s) => s.byCoin[s.activeCoin]);
  const markPx = useMarketStore((s) => s.contextsByCoin[s.activeCoin]?.markPx);

  const { address: accountAddress, clearinghouseState, openOrders } = useActiveAccountView();

  // SSR-safe local timezone badge (empty on server, browser-local abbreviation on client).
  const localTzLabel = useSyncExternalStore(subscribeNoop, getClientTzLabel, getServerTzLabel);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const fetchRequestIdRef = useRef(0);

  const [retryToken, setRetryToken] = useState(0);
  const [feedState, setFeedState] = useState<FeedSnapshotState>({
    key: "",
    error: null,
    loadedBarCount: null,
    lastCandleClose: null,
  });
  const [hoverOhlc, setHoverOhlc] = useState<HoverOhlcState | null>(null);

  const hoverKey = `${marketDataSource}|${activeCoin}|${activeInterval}`;
  const feedKey = `${hoverKey}|${String(chartSelectionEpoch)}|${String(retryToken)}`;
  const isCurrentFeedSettled = universeLoaded && hasActiveMarket && feedState.key === feedKey;

  const isLoading = !isCurrentFeedSettled;
  const chartError = isCurrentFeedSettled ? feedState.error : null;
  const loadedBarCount = isCurrentFeedSettled ? feedState.loadedBarCount : null;
  const lastCandleClose = isCurrentFeedSettled ? feedState.lastCandleClose : null;
  const visibleHoverOhlc = hoverOhlc && hoverOhlc.key === hoverKey ? hoverOhlc : null;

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

  // Initialize Lightweight Charts v5 instance once on mount and keep its container permanently mounted.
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
      localization: {
        timeFormatter: (time: Time) => formatLocalChartTooltipTime(time),
      },
      rightPriceScale: {
        borderColor: "#181f2e",
      },
      timeScale: {
        borderColor: "#181f2e",
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType, locale: string) =>
          formatLocalTickMark(time, tickMarkType, locale),
      },
      width: Math.max(container.clientWidth, 1),
      height: Math.max(container.clientHeight, 1),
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
        const marketState = useMarketStore.getState();
        const currentHoverKey = `${marketState.marketDataSource}|${marketState.activeCoin}|${marketState.activeInterval}`;
        setHoverOhlc({
          key: currentHoverKey,
          time: formatLocalChartTooltipTime(param.time),
          o: String(dataPoint.open),
          h: String(dataPoint.high),
          l: String(dataPoint.low),
          c: String(dataPoint.close),
        });
      } else {
        setHoverOhlc(null);
      }
    });

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width = Math.floor(entry.contentRect.width);
      const height = Math.floor(entry.contentRect.height);
      if (width > 0 && height > 0) {
        chart.resize(width, height);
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

  // Fetch interval-scaled historical candles & stream live WS candles with full race protection.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    const requestId = ++fetchRequestIdRef.current;
    const abortController = new AbortController();

    // Clear stale bars and price lines immediately on coin/interval/source switch.
    clearAllPriceLines();
    series.setData([]);
    chart.priceScale("right").applyOptions({ autoScale: true });

    // Wait until the target network's universe has finished loading so we never fetch stale coins
    // or fallback decimals mid-reset.
    if (!universeLoaded || !hasActiveMarket) {
      void hyperliquidWsManager.unsubscribeCandles();
      return () => {
        abortController.abort();
      };
    }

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

    // Per-request state preventing live WS frames from updating the series before setData commits
    // or with out-of-order timestamps that would cause Lightweight Charts to throw.
    let snapshotCommitted = false;
    let lastCommittedTime: UTCTimestamp | null = null;
    const liveBuffer: ValidatedCandle[] = [];

    const applySafeLiveBar = (bar: CandlestickData<UTCTimestamp>, closeStr: string) => {
      if (!canApplyLiveCandleUpdate(bar.time, lastCommittedTime)) {
        return;
      }
      const activeSeries = seriesRef.current;
      if (!activeSeries) return;
      try {
        const isNewBar = lastCommittedTime === null || Number(bar.time) > Number(lastCommittedTime);
        activeSeries.update(bar);
        lastCommittedTime = bar.time;
        setFeedState((prev) => {
          if (prev.key !== feedKey) return prev;
          const prevCount = prev.loadedBarCount ?? 0;
          return {
            ...prev,
            lastCandleClose: closeStr,
            loadedBarCount: isNewBar ? prevCount + 1 : Math.max(prevCount, 1),
          };
        });
      } catch {
        // Ignore transient chart update anomalies rather than dropping rendering.
      }
    };

    const handleLiveCandle = (liveCandle: ValidatedCandle) => {
      if (abortController.signal.aborted || requestId !== fetchRequestIdRef.current) {
        return;
      }
      if (!snapshotCommitted) {
        if (liveBuffer.length >= MAX_BUFFERED_LIVE_TICKS) {
          liveBuffer.shift();
        }
        liveBuffer.push(liveCandle);
        return;
      }
      const bar = toChartCandle(liveCandle);
      if (bar !== null) {
        applySafeLiveBar(bar, liveCandle.c);
      }
    };

    // Start live candle subscription alongside snapshot; ticks are buffered until setData commits.
    void hyperliquidWsManager.subscribeCandles(
      activeCoin,
      activeInterval,
      marketDataSource,
      handleLiveCandle,
      abortController.signal,
    );

    async function loadSnapshot() {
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
          void hyperliquidWsManager.unsubscribeCandles();
          setFeedState({
            key: feedKey,
            error: "Unexpected candlestick snapshot format from Hyperliquid.",
            loadedBarCount: null,
            lastCandleClose: null,
          });
          return;
        }

        const normalized = normalizeSnapshotCandles(parsed.data);

        // Re-apply exact sub-penny precision using latest markPx or bar close BEFORE setData.
        const latestStore = useMarketStore.getState();
        const resolvedFormat = deriveChartPriceFormat(
          latestStore.contextsByCoin[activeCoin]?.markPx ?? normalized.latestClose,
          latestStore.byCoin[activeCoin]?.szDecimals ?? 4,
        );
        const activeSeries = seriesRef.current;
        const activeChart = chartRef.current;
        if (!activeSeries || !activeChart) {
          return;
        }

        activeSeries.applyOptions({
          priceFormat: {
            type: "price",
            precision: resolvedFormat.precision,
            minMove: resolvedFormat.minMove,
          },
        });

        // Ensure canvas dimensions reflect the mounted container before plotting.
        const el = containerRef.current;
        if (el && el.clientWidth > 0 && el.clientHeight > 0) {
          activeChart.resize(Math.floor(el.clientWidth), Math.floor(el.clientHeight));
        }

        activeSeries.setData(normalized.bars);
        lastCommittedTime = normalized.lastTime;
        snapshotCommitted = true;

        // Re-enable right price scale autoScale so switching BTC (~$90k) <-> ZORA (~$0.003)
        // never strands new candles off-screen.
        activeChart.priceScale("right").applyOptions({ autoScale: true });

        const logicalRange = computeInitialVisibleLogicalRange(normalized.bars.length);
        if (logicalRange !== null) {
          activeChart.timeScale().setVisibleLogicalRange(logicalRange);
        } else {
          activeChart.timeScale().fitContent();
        }

        let totalBars = normalized.bars.length;
        let finalClose = normalized.latestClose;

        // Flush any monotonic WS ticks that arrived while the historical snapshot was in-flight.
        if (liveBuffer.length > 0) {
          const flushed = mergeBufferedLiveCandles(liveBuffer, lastCommittedTime);
          liveBuffer.length = 0;
          for (const updateBar of flushed.updates) {
            try {
              const isNewBar =
                lastCommittedTime === null || Number(updateBar.time) > Number(lastCommittedTime);
              activeSeries.update(updateBar);
              lastCommittedTime = updateBar.time;
              if (isNewBar) {
                totalBars += 1;
              }
            } catch {
              // Skip any anomalous buffered tick safely.
            }
          }
          if (flushed.latestClose !== null) {
            finalClose = flushed.latestClose;
          }
        }

        setFeedState({
          key: feedKey,
          error: null,
          loadedBarCount: totalBars,
          lastCandleClose: finalClose,
        });
      } catch (err: unknown) {
        if (abortController.signal.aborted || requestId !== fetchRequestIdRef.current) {
          return;
        }
        void hyperliquidWsManager.unsubscribeCandles();
        setFeedState({
          key: feedKey,
          error: err instanceof Error ? err.message : "Failed to load candlestick feed.",
          loadedBarCount: null,
          lastCandleClose: null,
        });
      }
    }

    void loadSnapshot();

    return () => {
      abortController.abort();
      liveBuffer.length = 0;
      clearAllPriceLines();
      void hyperliquidWsManager.unsubscribeCandles();
    };
  }, [activeCoin, activeInterval, marketDataSource, universeLoaded, hasActiveMarket, feedKey]);

  // Deterministically synchronize Entry, Liquidation, and Open Order price lines.
  // Explicitly clears all active lines immediately on coin, timeframe, account, universe, or Demo Mode toggle.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    clearAllPriceLines();

    if (!universeLoaded || !accountAddress || isReadOnlyMainnet) {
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
    universeLoaded,
    accountAddress,
    activeCoin,
    activeInterval,
    clearinghouseState,
    openOrders,
    isReadOnlyMainnet,
    isDemoMode,
  ]);

  const effectiveError = !universeLoaded && universeError ? universeError : chartError;
  const showLoadingOverlay = isLoading && !effectiveError;
  const showEmptyOverlay = !isLoading && !effectiveError && loadedBarCount === 0;
  const showSparseNote =
    !isLoading &&
    !effectiveError &&
    loadedBarCount !== null &&
    loadedBarCount > 0 &&
    loadedBarCount < SPARSE_BAR_THRESHOLD &&
    marketDataSource === "testnet";

  const handleRetry = () => {
    if (!universeLoaded && universeError) {
      requestUniverseReload();
      return;
    }
    setRetryToken((prev) => prev + 1);
  };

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
          {visibleHoverOhlc ? (
            <div className="font-mono-num flex flex-wrap items-center gap-2.5 text-[#8a94a6]">
              {visibleHoverOhlc.time ? (
                <span className="text-[#657084]">
                  {visibleHoverOhlc.time}
                  {localTzLabel ? ` ${localTzLabel}` : ""}
                </span>
              ) : null}
              <span>
                O{" "}
                <strong className="font-medium text-[#eef2f8]">
                  {formatDisplayNumber(visibleHoverOhlc.o, priceFormat.precision)}
                </strong>
              </span>
              <span>
                H{" "}
                <strong className="font-medium text-emerald-400">
                  {formatDisplayNumber(visibleHoverOhlc.h, priceFormat.precision)}
                </strong>
              </span>
              <span>
                L{" "}
                <strong className="font-medium text-rose-400">
                  {formatDisplayNumber(visibleHoverOhlc.l, priceFormat.precision)}
                </strong>
              </span>
              <span>
                C{" "}
                <strong className="font-medium text-[#eef2f8]">
                  {formatDisplayNumber(visibleHoverOhlc.c, priceFormat.precision)}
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
              {localTzLabel ? ` · ${localTzLabel}` : ""}
            </span>
          )}
        </div>
      </div>

      {/* Chart Canvas Container (permanently mounted; overlays sit above without unmounting canvas) */}
      <div className="relative min-h-[340px] min-w-0 flex-1 overflow-hidden">
        <div ref={containerRef} className="absolute inset-0" />

        {showLoadingOverlay ? (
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

        {effectiveError ? (
          <div className="absolute inset-x-4 top-4 z-10 flex items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-[#1a0f14]/95 px-3 py-2 text-xs text-rose-200 shadow-lg">
            <span>{effectiveError}</span>
            <button
              type="button"
              onClick={handleRetry}
              className="shrink-0 rounded-md border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
