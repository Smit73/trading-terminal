import { create } from "zustand";
import {
  cancelPaperOrder,
  createInitialPaperAccount,
  evaluateDemoMarketTick,
  executePaperOrder,
  updatePaperLeverage,
  type PaperAccountState,
  type PaperEngineEvent,
  type PaperMarketQuote,
} from "@/lib/demo/paper-engine";
import type { ValidatedPerpAssetCtx } from "@/lib/hyperliquid/schemas";
import type { OrderExecutionAnalysis, PerpOrderSubmission } from "@/lib/math/order-builder";
import { useMarketStore } from "./market-store";
import { useTicketStore } from "./ticket-store";

interface DemoStoreState {
  account: PaperAccountState;
  placeOrder: (params: {
    payload: PerpOrderSubmission;
    quote: PaperMarketQuote;
    contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
  }) => OrderExecutionAnalysis;
  cancelOrder: (oid: number) => void;
  updateLeverage: (params: {
    coin: string;
    isCross: boolean;
    leverage: number;
    onlyIsolated: boolean;
    maxLeverage: number;
  }) => void;
  processMarketTick: (params: {
    contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
    activeBook?: { coin: string; bestBidPx?: string; bestAskPx?: string };
  }) => PaperEngineEvent[];
  resetPaperAccount: () => void;
}

/**
 * Dedicated client-side Zustand store holding `$10,000` Paper Demo Mode state,
 * strictly segregated from `useAccountStore` (live wallet state) so live funds,
 * Testnet positions, and wallet signers can never be touched in Demo Mode.
 */
export const useDemoStore = create<DemoStoreState>((set, get) => ({
  account: createInitialPaperAccount(),

  placeOrder: ({ payload, quote, contextsByCoin }) => {
    const result = executePaperOrder({
      state: get().account,
      payload,
      quote,
      contextsByCoin,
    });
    if (!result.ok) {
      throw new Error(result.error);
    }
    set({ account: result.nextState });
    return result.analysis;
  },

  cancelOrder: (oid) => {
    set((state) => ({ account: cancelPaperOrder(state.account, oid) }));
  },

  updateLeverage: (params) => {
    set((state) => ({ account: updatePaperLeverage(state.account, params) }));
  },

  processMarketTick: ({ contextsByCoin, activeBook }) => {
    const current = get().account;
    if (Object.keys(current.positions).length === 0 && current.openOrders.length === 0) {
      return [];
    }
    const { nextState, events, mutated } = evaluateDemoMarketTick({
      state: current,
      contextsByCoin,
      activeBook,
    });
    if (mutated) {
      set({ account: nextState });
    }
    return events;
  },

  resetPaperAccount: () => {
    set({ account: createInitialPaperAccount() });
    const marketState = useMarketStore.getState();
    const activeMarket = marketState.byCoin[marketState.activeCoin];
    const ticket = useTicketStore.getState();
    ticket.setMarginMode(activeMarket?.onlyIsolated ? "isolated" : "cross");
    ticket.setLeverage(Math.min(5, activeMarket?.maxLeverage ?? 5));
  },
}));
