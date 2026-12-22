"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { WagmiProvider, useConnection } from "wagmi";
import { getInfoClient } from "@/lib/hyperliquid/clients";
import { getHyperliquidConfig, shouldAutoEnableDemoMode } from "@/lib/hyperliquid/config";
import { metaAndAssetCtxsSchema } from "@/lib/hyperliquid/schemas";
import { buildCorePerpUniverse } from "@/lib/hyperliquid/universe";
import { hyperliquidWsManager } from "@/lib/hyperliquid/ws-manager";
import { sessionAgentManager } from "@/lib/wallet/session-agent";
import { createPerpsWagmiConfig } from "@/lib/wallet/wagmi";
import { useDemoStore } from "@/stores/demo-store";
import { useMarketStore } from "@/stores/market-store";
import { useSessionStore } from "@/stores/session-store";
import { useTicketStore } from "@/stores/ticket-store";

/**
 * Bootstraps core Hyperliquid perp universe metadata, manages WebSocket lifecycles,
 * wires external Zustand tick evaluation for Paper Demo Mode (outside React render loops),
 * and enforces strict ephemeral session-agent teardown on wallet disconnect or account switch.
 */
function TerminalBootstrap() {
  const { address, isConnected } = useConnection();
  const activeCoin = useMarketStore((s) => s.activeCoin);
  const marketDataSource = useMarketStore((s) => s.marketDataSource);
  const universeLoaded = useMarketStore((s) => s.universeLoaded);
  const universeReloadToken = useMarketStore((s) => s.universeReloadToken);
  const hasActiveMarket = useMarketStore((s) => Boolean(s.byCoin[s.activeCoin]));
  const activeMarket = useMarketStore((s) => s.byCoin[s.activeCoin]);
  const prevAddressRef = useRef<string | null>(null);

  // Auto-enable Paper Demo Mode only when `?demo=1` or `NEXT_PUBLIC_DEFAULT_DEMO_MODE=true`.
  useEffect(() => {
    const config = getHyperliquidConfig();
    const shouldEnable = shouldAutoEnableDemoMode({
      search: window.location.search,
      defaultDemoMode: config.defaultDemoMode,
    });
    if (shouldEnable) {
      useMarketStore.getState().setDemoMode(true);
    }
  }, []);

  // External Zustand market-tick subscriber evaluating Demo resting limits, TP/SL, and liquidations
  // strictly outside React render loops so high-frequency Mainnet ticks never re-render AppProviders.
  useEffect(() => {
    return useMarketStore.subscribe((state, prevState) => {
      if (!state.isDemoMode) {
        return;
      }
      const ctxChanged = state.contextsByCoin !== prevState.contextsByCoin;
      const bookChanged = state.l2Book !== prevState.l2Book;
      if (!ctxChanged && !bookChanged) {
        return;
      }

      const activeBook = state.l2Book
        ? {
            coin: state.l2Book.coin,
            bestBidPx: state.l2Book.levels[0][0]?.px,
            bestAskPx: state.l2Book.levels[1][0]?.px,
          }
        : undefined;

      const events = useDemoStore.getState().processMarketTick({
        contextsByCoin: state.contextsByCoin,
        activeBook,
      });

      if (events.length > 0) {
        const pushAlert = useTicketStore.getState().pushAlert;
        for (const ev of events) {
          pushAlert(ev.severity, ev.message, ev.persistent);
        }
      }
    });
  }, []);

  // Sync in-memory session agent public metadata into Zustand + wipe on page unload.
  useEffect(() => {
    const unsubscribe = sessionAgentManager.subscribe((activeMeta) => {
      useSessionStore.getState().setActiveSession(activeMeta);
    });

    const handleBeforeUnload = () => {
      sessionAgentManager.wipeAll();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, []);

  // Load core Hyperliquid perp DEX universe for the active marketDataSource (isolated per network).
  useEffect(() => {
    const controller = new AbortController();

    async function loadUniverse() {
      try {
        const info = getInfoClient(marketDataSource);
        // Explicitly request default core perp DEX (empty dex) — never mix third-party HIP-3 markets.
        const raw = await info.metaAndAssetCtxs({ dex: "" }, controller.signal);
        if (controller.signal.aborted) return;

        const parsed = metaAndAssetCtxsSchema.safeParse(raw);
        if (!parsed.success) {
          useMarketStore
            .getState()
            .setUniverseError(
              "Received unexpected market metadata from Hyperliquid.",
              marketDataSource,
            );
          return;
        }

        const [meta, assetCtxs] = parsed.data;
        const built = buildCorePerpUniverse(meta.universe, assetCtxs);
        useMarketStore.getState().setUniverse(built, marketDataSource);
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        useMarketStore
          .getState()
          .setUniverseError(
            err instanceof Error ? err.message : "Failed to load Hyperliquid markets.",
            marketDataSource,
          );
      }
    }

    void loadUniverse();
    const timer = window.setInterval(() => {
      void loadUniverse();
    }, 60_000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [marketDataSource, universeReloadToken]);

  // Subscribe to active coin L2 book & live asset context streams once the target universe is ready.
  useEffect(() => {
    if (!universeLoaded || !hasActiveMarket) {
      return;
    }
    const controller = new AbortController();
    void hyperliquidWsManager.subscribeActiveMarket(
      activeCoin,
      marketDataSource,
      controller.signal,
    );
    return () => {
      controller.abort();
      void hyperliquidWsManager.unsubscribeActiveMarket();
    };
  }, [activeCoin, marketDataSource, universeLoaded, hasActiveMarket]);

  // Enforce per-coin `onlyIsolated` and `maxLeverage` whenever active market changes.
  useEffect(() => {
    if (activeMarket) {
      useTicketStore.getState().syncForMarket(activeMarket);
    }
  }, [activeMarket]);

  // Immediately wipe ephemeral session agent & reset account state on disconnect / onAccountsChanged.
  useEffect(() => {
    const normalized = isConnected && address ? address.toLowerCase() : null;
    const prev = prevAddressRef.current;

    if (prev !== normalized) {
      sessionAgentManager.wipeAll();
      useSessionStore.getState().clearSessionState();
      prevAddressRef.current = normalized;
    }

    if (isConnected && address) {
      void hyperliquidWsManager.subscribeAccount(address);
    } else {
      void hyperliquidWsManager.unsubscribeAccount();
    }
  }, [address, isConnected]);

  return null;
}

/**
 * Root client providers wiring Wagmi (zero external RPC polling), React Query, and
 * Hyperliquid market/account/demo/session lifecycles.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const [wagmiConfig] = useState(() => createPerpsWagmiConfig());
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: false,
          },
        },
      }),
  );

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <TerminalBootstrap />
        {children}
      </QueryClientProvider>
    </WagmiProvider>
  );
}
