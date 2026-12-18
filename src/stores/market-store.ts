import { create } from "zustand";
import { isReadOnlyMainnetDataMode } from "@/lib/hyperliquid/clients";
import { getHyperliquidConfig, type HyperliquidNetwork } from "@/lib/hyperliquid/config";
import type {
  CandleInterval,
  ValidatedL2Book,
  ValidatedPerpAssetCtx,
} from "@/lib/hyperliquid/schemas";
import type { CorePerpMarket, CorePerpUniverse } from "@/lib/hyperliquid/universe";

/** Live WebSocket connection status displayed in the terminal top bar. */
export type WsConnectionStatus = "connecting" | "connected" | "reconnecting" | "error";

interface MarketState {
  /** Active market data feed source (`"testnet"` default; `"mainnet"` allowed for read-only viewing). */
  marketDataSource: HyperliquidNetwork;
  /** True when execution is Testnet while viewing live Mainnet market data strictly read-only. */
  isReadOnlyMainnet: boolean;
  markets: CorePerpMarket[];
  byCoin: Record<string, CorePerpMarket>;
  byAssetIndex: Record<number, CorePerpMarket>;
  contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
  activeCoin: string;
  activeInterval: CandleInterval;
  l2Book: ValidatedL2Book | null;
  wsStatus: WsConnectionStatus;
  universeLoaded: boolean;
  universeError: string | null;
  showOrderBook: boolean;
  setMarketDataSource: (source: HyperliquidNetwork) => void;
  setUniverse: (universe: CorePerpUniverse, expectedSource: HyperliquidNetwork) => void;
  setUniverseError: (error: string) => void;
  updateAssetCtx: (
    coin: string,
    ctx: ValidatedPerpAssetCtx,
    expectedSource: HyperliquidNetwork,
  ) => void;
  setL2Book: (book: ValidatedL2Book | null, expectedSource?: HyperliquidNetwork) => void;
  setActiveCoin: (coin: string) => void;
  setActiveInterval: (interval: CandleInterval) => void;
  setWsStatus: (status: WsConnectionStatus) => void;
  toggleOrderBook: () => void;
}

const initialExecutionNetwork = getHyperliquidConfig().network;

/**
 * Zustand store holding core perpetual universe metadata and high-frequency WebSocket
 * market streams outside React render loops.
 *
 * Switching `marketDataSource` atomically clears universe indices, contexts, and L2 book
 * so Testnet and Mainnet `meta.universe` asset indices can NEVER mix.
 */
export const useMarketStore = create<MarketState>((set) => ({
  marketDataSource: initialExecutionNetwork,
  isReadOnlyMainnet: false,
  markets: [],
  byCoin: {},
  byAssetIndex: {},
  contextsByCoin: {},
  activeCoin: "BTC",
  activeInterval: "15m",
  l2Book: null,
  wsStatus: "connecting",
  universeLoaded: false,
  universeError: null,
  showOrderBook: true,

  setMarketDataSource: (source) =>
    set((state) => {
      if (state.marketDataSource === source) {
        return state;
      }
      const executionNetwork = getHyperliquidConfig().network;
      return {
        marketDataSource: source,
        isReadOnlyMainnet: isReadOnlyMainnetDataMode(executionNetwork, source),
        // Atomic wipe prevents any Testnet/Mainnet asset-index or context cross-contamination.
        markets: [],
        byCoin: {},
        byAssetIndex: {},
        contextsByCoin: {},
        l2Book: null,
        universeLoaded: false,
        universeError: null,
        wsStatus: "connecting",
      };
    }),

  setUniverse: (universe, expectedSource) =>
    set((state) => {
      if (state.marketDataSource !== expectedSource) {
        return state;
      }
      const nextActiveCoin = universe.byCoin[state.activeCoin]
        ? state.activeCoin
        : (universe.markets[0]?.coin ?? "BTC");
      return {
        markets: universe.markets,
        byCoin: universe.byCoin,
        byAssetIndex: universe.byAssetIndex,
        contextsByCoin: { ...state.contextsByCoin, ...universe.contextsByCoin },
        activeCoin: nextActiveCoin,
        universeLoaded: true,
        universeError: null,
      };
    }),

  setUniverseError: (error) => set({ universeError: error }),

  updateAssetCtx: (coin, ctx, expectedSource) =>
    set((state) => {
      if (state.marketDataSource !== expectedSource) {
        return state;
      }
      return {
        contextsByCoin: {
          ...state.contextsByCoin,
          [coin]: ctx,
        },
      };
    }),

  setL2Book: (book, expectedSource) =>
    set((state) => {
      if (expectedSource && state.marketDataSource !== expectedSource) {
        return state;
      }
      return { l2Book: book };
    }),

  setActiveCoin: (coin) =>
    set((state) => (state.activeCoin === coin ? state : { activeCoin: coin, l2Book: null })),

  setActiveInterval: (interval) => set({ activeInterval: interval }),

  setWsStatus: (wsStatus) => set({ wsStatus }),

  toggleOrderBook: () => set((state) => ({ showOrderBook: !state.showOrderBook })),
}));
