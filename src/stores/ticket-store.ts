import { create } from "zustand";
import type { CorePerpMarket } from "@/lib/hyperliquid/universe";
import { clampAssetConstraints } from "@/lib/math/order-builder";
import { DEFAULT_SLIPPAGE_PCT } from "@/lib/math/slippage";

/** Severity level for execution & safety alert banners. */
export type AlertSeverity = "info" | "success" | "warning" | "danger";

/** Dismissible terminal notification item (persists critical partial-fill warnings until acknowledged). */
export interface TerminalAlert {
  id: string;
  severity: AlertSeverity;
  message: string;
  persistent: boolean;
  createdAtMs: number;
}

interface TicketState {
  side: "long" | "short";
  orderType: "market" | "limit";
  marginMode: "cross" | "isolated";
  leverage: number;
  usdSize: string;
  limitPrice: string;
  slippagePct: string;
  takeProfitPx: string;
  stopLossPx: string;
  reduceOnly: boolean;
  postOnly: boolean;
  advancedOpen: boolean;
  alerts: TerminalAlert[];
  setSide: (side: "long" | "short") => void;
  setOrderType: (orderType: "market" | "limit") => void;
  setMarginMode: (marginMode: "cross" | "isolated") => void;
  setLeverage: (leverage: number) => void;
  setUsdSize: (usdSize: string) => void;
  setLimitPrice: (limitPrice: string) => void;
  setSlippagePct: (slippagePct: string) => void;
  setTakeProfitPx: (takeProfitPx: string) => void;
  setStopLossPx: (stopLossPx: string) => void;
  setReduceOnly: (reduceOnly: boolean) => void;
  setPostOnly: (postOnly: boolean) => void;
  toggleAdvanced: () => void;
  fillLimitPriceFromBook: (px: string) => void;
  syncForMarket: (market: CorePerpMarket) => void;
  pushAlert: (severity: AlertSeverity, message: string, persistent?: boolean) => void;
  dismissAlert: (id: string) => void;
}

let alertSequence = 0;

/**
 * Zustand store managing Order Ticket inputs, per-market constraint enforcement (`onlyIsolated`,
 * `maxLeverage`), orderbook click-to-fill bridging, and execution safety alerts.
 */
export const useTicketStore = create<TicketState>((set) => ({
  side: "long",
  orderType: "market",
  marginMode: "cross",
  leverage: 5,
  usdSize: "",
  limitPrice: "",
  slippagePct: DEFAULT_SLIPPAGE_PCT,
  takeProfitPx: "",
  stopLossPx: "",
  reduceOnly: false,
  postOnly: false,
  advancedOpen: false,
  alerts: [],

  setSide: (side) => set({ side }),

  setOrderType: (orderType) =>
    set((state) => ({
      orderType,
      // Post-Only (ALO) is invalid for Market IoC orders.
      postOnly: orderType === "market" ? false : state.postOnly,
    })),

  setMarginMode: (marginMode) => set({ marginMode }),
  setLeverage: (leverage) => set({ leverage }),
  setUsdSize: (usdSize) => set({ usdSize }),
  setLimitPrice: (limitPrice) => set({ limitPrice }),
  setSlippagePct: (slippagePct) => set({ slippagePct }),
  setTakeProfitPx: (takeProfitPx) => set({ takeProfitPx }),
  setStopLossPx: (stopLossPx) => set({ stopLossPx }),

  setReduceOnly: (reduceOnly) =>
    set((state) => ({
      reduceOnly,
      // Clear TP/SL when switching into Reduce-Only to prevent invalid bracket combos.
      takeProfitPx: reduceOnly ? "" : state.takeProfitPx,
      stopLossPx: reduceOnly ? "" : state.stopLossPx,
    })),

  setPostOnly: (postOnly) => set({ postOnly }),
  toggleAdvanced: () => set((state) => ({ advancedOpen: !state.advancedOpen })),

  fillLimitPriceFromBook: (px) =>
    set({
      orderType: "limit",
      limitPrice: px,
    }),

  syncForMarket: (market) =>
    set((state) => {
      const enforced = clampAssetConstraints({
        requestedLeverage: state.leverage,
        requestedMarginMode: state.marginMode,
        maxLeverage: market.maxLeverage,
        onlyIsolated: market.onlyIsolated,
      });

      return {
        leverage: enforced.leverage,
        marginMode: enforced.marginMode,
        // Reset price-denominated fields on market switch so old coin prices never bleed across coins.
        limitPrice: "",
        takeProfitPx: "",
        stopLossPx: "",
      };
    }),

  pushAlert: (severity, message, persistent = false) =>
    set((state) => {
      alertSequence += 1;
      const next: TerminalAlert = {
        id: `alert-${String(alertSequence)}`,
        severity,
        message,
        persistent,
        createdAtMs: Date.now(),
      };
      return {
        alerts: [next, ...state.alerts].slice(0, 5),
      };
    }),

  dismissAlert: (id) =>
    set((state) => ({
      alerts: state.alerts.filter((a) => a.id !== id),
    })),
}));
