"use client";

import { useCallback, useMemo } from "react";
import { useConnection, useWalletClient } from "wagmi";
import type { TradingExecutionAdapter } from "@/lib/execution/adapter";
import { createLiveHyperliquidAdapter } from "@/lib/execution/live-hyperliquid-adapter";
import { hyperliquidWsManager } from "@/lib/hyperliquid/ws-manager";
import { useMarketStore } from "@/stores/market-store";

/**
 * Provides the active {@link TradingExecutionAdapter} to trading UI components.
 *
 * Automatically hard-disables execution when Read-Only Mainnet Market Data mode is active,
 * and cleanly isolates UI components for a future Phase 5 Portfolio Demo Mode adapter.
 */
export function useTradingExecution(): TradingExecutionAdapter {
  const { address } = useConnection();
  const { data: walletClient } = useWalletClient();
  const isReadOnlyMainnet = useMarketStore((s) => s.isReadOnlyMainnet);

  const onRefreshAccount = useCallback(async () => {
    if (!address) return;
    await hyperliquidWsManager.refreshAccountSnapshot(address);
  }, [address]);

  return useMemo(
    () =>
      createLiveHyperliquidAdapter({
        connectedAddress: address,
        walletClient,
        isReadOnlyMarketData: isReadOnlyMainnet,
        onRefreshAccount,
      }),
    [address, walletClient, isReadOnlyMainnet, onRefreshAccount],
  );
}
