"use client";

import { useCallback, useMemo } from "react";
import { useConnection, useWalletClient } from "wagmi";
import type { TradingExecutionAdapter } from "@/lib/execution/adapter";
import { createDemoTradingAdapter } from "@/lib/execution/demo-adapter";
import { createLiveHyperliquidAdapter } from "@/lib/execution/live-hyperliquid-adapter";
import { hyperliquidWsManager } from "@/lib/hyperliquid/ws-manager";
import { useMarketStore } from "@/stores/market-store";

/**
 * Provides the active {@link TradingExecutionAdapter} to trading UI components.
 *
 * Routes cleanly between:
 * - {@link createDemoTradingAdapter} when Paper Demo Mode is active (zero real signing), and
 * - {@link createLiveHyperliquidAdapter} otherwise (hard-disabled in Read-Only Mainnet view).
 */
export function useTradingExecution(): TradingExecutionAdapter {
  const { address } = useConnection();
  const { data: walletClient } = useWalletClient();
  const isDemoMode = useMarketStore((s) => s.isDemoMode);
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);

  const onRefreshAccount = useCallback(async () => {
    if (!address) return;
    await hyperliquidWsManager.refreshAccountSnapshot(address);
  }, [address]);

  return useMemo(() => {
    if (isDemoMode) {
      return createDemoTradingAdapter();
    }
    return createLiveHyperliquidAdapter({
      connectedAddress: address,
      walletClient,
      isReadOnlyMarketData: isReadOnlyMainnet,
      onRefreshAccount,
    });
  }, [isDemoMode, address, walletClient, isReadOnlyMainnet, onRefreshAccount]);
}
