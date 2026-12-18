"use client";

import { useMemo } from "react";
import { useConnection } from "wagmi";
import { DEMO_PAPER_ADDRESS, derivePaperClearinghouseState } from "@/lib/demo/paper-engine";
import type {
  ValidatedClearinghouseState,
  ValidatedFrontendOpenOrder,
  ValidatedUserFill,
} from "@/lib/hyperliquid/schemas";
import { useAccountStore } from "@/stores/account-store";
import { useDemoStore } from "@/stores/demo-store";
import { useMarketStore } from "@/stores/market-store";

/** Unified account state projection consumed seamlessly by Chart, OrderTicket, and AccountDrawer. */
export interface ActiveAccountView {
  /** True when either Paper Demo Mode is active OR a live EVM wallet is connected. */
  isAccountActive: boolean;
  /** True when rendering client-side $10,000 Paper Demo state. */
  isDemoMode: boolean;
  /** Connected EVM address (live mode) or synthetic paper placeholder (Demo Mode). */
  address: `0x${string}` | null;
  clearinghouseState: ValidatedClearinghouseState | null;
  openOrders: ValidatedFrontendOpenOrder[];
  fills: ValidatedUserFill[];
  approvedMaxBuilderFeeTenthsBps: number | null;
  isLoadingAccount: boolean;
}

/**
 * Selects either the isolated client-side Paper Demo account (when `isDemoMode === true`,
 * zero wallet required) or the live Hyperliquid wallet account state, allowing UI components
 * to render positions, orders, fills, margin summaries, and chart price lines identically.
 */
export function useActiveAccountView(): ActiveAccountView {
  const { address: liveWalletAddress, isConnected } = useConnection();
  const isDemoMode = useMarketStore((s) => s.isDemoMode);
  const contextsByCoin = useMarketStore((s) => s.contextsByCoin);

  const liveClearinghouse = useAccountStore((s) => s.clearinghouseState);
  const liveOpenOrders = useAccountStore((s) => s.openOrders);
  const liveFills = useAccountStore((s) => s.fills);
  const liveApprovedBuilderFee = useAccountStore((s) => s.approvedMaxBuilderFeeTenthsBps);
  const liveLoading = useAccountStore((s) => s.isLoadingAccount);

  const demoAccount = useDemoStore((s) => s.account);

  const demoClearinghouse = useMemo(() => {
    if (!isDemoMode) return null;
    return derivePaperClearinghouseState(demoAccount, contextsByCoin);
  }, [isDemoMode, demoAccount, contextsByCoin]);

  if (isDemoMode) {
    return {
      isAccountActive: true,
      isDemoMode: true,
      address: DEMO_PAPER_ADDRESS,
      clearinghouseState: demoClearinghouse,
      openOrders: demoAccount.openOrders,
      fills: demoAccount.fills,
      approvedMaxBuilderFeeTenthsBps: null,
      isLoadingAccount: false,
    };
  }

  return {
    isAccountActive: Boolean(isConnected && liveWalletAddress),
    isDemoMode: false,
    address: isConnected && liveWalletAddress ? liveWalletAddress : null,
    clearinghouseState: liveClearinghouse,
    openOrders: liveOpenOrders,
    fills: liveFills,
    approvedMaxBuilderFeeTenthsBps: liveApprovedBuilderFee,
    isLoadingAccount: liveLoading,
  };
}
