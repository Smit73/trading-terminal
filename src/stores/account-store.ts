import { create } from "zustand";
import type {
  ValidatedClearinghouseState,
  ValidatedFrontendOpenOrder,
  ValidatedUserFill,
} from "@/lib/hyperliquid/schemas";

interface AccountState {
  address: `0x${string}` | null;
  clearinghouseState: ValidatedClearinghouseState | null;
  openOrders: ValidatedFrontendOpenOrder[];
  fills: ValidatedUserFill[];
  approvedMaxBuilderFeeTenthsBps: number | null;
  isLoadingAccount: boolean;
  accountError: string | null;
  setAddress: (address: `0x${string}` | null) => void;
  setClearinghouseState: (state: ValidatedClearinghouseState | null) => void;
  setOpenOrders: (orders: ValidatedFrontendOpenOrder[]) => void;
  setFills: (fills: ValidatedUserFill[]) => void;
  prependFills: (newFills: ValidatedUserFill[]) => void;
  setApprovedMaxBuilderFee: (feeTenthsBps: number | null) => void;
  setLoadingAccount: (loading: boolean) => void;
  setAccountError: (error: string | null) => void;
  resetAccount: () => void;
}

/** Maximum recent fills retained in memory for the Bottom Account Drawer. */
const MAX_RETAINED_FILLS = 100;

/**
 * Zustand store for connected wallet account state (`clearinghouseState`, `frontendOpenOrders`,
 * `userFills`, and `maxBuilderFee`). Atomically reset via `resetAccount()` on wallet disconnect
 * or `onAccountsChanged` so account data can never bleed across wallets.
 */
export const useAccountStore = create<AccountState>((set) => ({
  address: null,
  clearinghouseState: null,
  openOrders: [],
  fills: [],
  approvedMaxBuilderFeeTenthsBps: null,
  isLoadingAccount: false,
  accountError: null,

  setAddress: (address) => set({ address }),
  setClearinghouseState: (clearinghouseState) => set({ clearinghouseState }),
  setOpenOrders: (openOrders) => set({ openOrders }),
  setFills: (fills) =>
    set({
      fills: [...fills].sort((a, b) => b.time - a.time).slice(0, MAX_RETAINED_FILLS),
    }),
  prependFills: (newFills) =>
    set((state) => {
      if (newFills.length === 0) {
        return state;
      }
      const seen = new Set<string>();
      const merged: ValidatedUserFill[] = [];
      for (const fill of [...newFills, ...state.fills]) {
        const key = `${String(fill.tid)}-${fill.hash}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(fill);
        }
      }
      merged.sort((a, b) => b.time - a.time);
      return { fills: merged.slice(0, MAX_RETAINED_FILLS) };
    }),
  setApprovedMaxBuilderFee: (approvedMaxBuilderFeeTenthsBps) =>
    set({ approvedMaxBuilderFeeTenthsBps }),
  setLoadingAccount: (isLoadingAccount) => set({ isLoadingAccount }),
  setAccountError: (accountError) => set({ accountError }),

  resetAccount: () =>
    set({
      address: null,
      clearinghouseState: null,
      openOrders: [],
      fills: [],
      approvedMaxBuilderFeeTenthsBps: null,
      isLoadingAccount: false,
      accountError: null,
    }),
}));
