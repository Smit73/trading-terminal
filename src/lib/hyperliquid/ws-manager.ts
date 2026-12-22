import type { ISubscription } from "@nktkas/hyperliquid";
import { getInfoClient, getSubscriptionClient } from "./clients";
import { getHyperliquidConfig, type HyperliquidNetwork } from "./config";
import {
  activeAssetCtxEventSchema,
  candleSchema,
  clearinghouseStateSchema,
  frontendOpenOrdersSchema,
  l2BookSchema,
  maxBuilderFeeSchema,
  userFillsSchema,
  type CandleInterval,
  type ValidatedCandle,
} from "./schemas";
import { useAccountStore } from "@/stores/account-store";
import { useMarketStore } from "@/stores/market-store";

/**
 * Manages Hyperliquid WebSocket subscriptions outside React render loops with deterministic
 * cleanup and monotonic generation tokens so stale streams can never bleed across coins,
 * timeframes, market-data networks, or wallets.
 */
class HyperliquidWsManager {
  private marketGeneration = 0;
  private candleGeneration = 0;
  private accountGeneration = 0;

  private activeL2Sub: ISubscription | null = null;
  private activeCtxSub: ISubscription | null = null;
  private activeCandleSub: ISubscription | null = null;
  private activeClearinghouseSub: ISubscription | null = null;
  private activeOpenOrdersSub: ISubscription | null = null;
  private activeFillsSub: ISubscription | null = null;

  private pendingMarketUnsubscribe: Promise<void> = Promise.resolve();
  private pendingCandleUnsubscribe: Promise<void> = Promise.resolve();

  private async safeUnsubscribe(sub: ISubscription | null): Promise<void> {
    if (!sub) return;
    try {
      await sub.unsubscribe();
    } catch {
      // Transport may already be closed or reconnecting; safe to ignore during teardown.
    }
  }

  /**
   * Unsubscribes stale `l2Book` and `activeAssetCtx` streams and subscribes to the newly
   * selected core perpetual coin on `source` (`"testnet"` or read-only `"mainnet"`).
   *
   * Serializes teardown ahead of re-subscription and propagates `signal` into transport
   * confirmation promises so rapid ticker/mode switches cannot race or leak subscriptions.
   */
  async subscribeActiveMarket(
    coin: string,
    source: HyperliquidNetwork,
    signal?: AbortSignal,
  ): Promise<void> {
    const generation = ++this.marketGeneration;

    const prevL2 = this.activeL2Sub;
    const prevCtx = this.activeCtxSub;
    this.activeL2Sub = null;
    this.activeCtxSub = null;

    const teardown = this.pendingMarketUnsubscribe.then(() =>
      Promise.all([this.safeUnsubscribe(prevL2), this.safeUnsubscribe(prevCtx)]).then(
        () => undefined,
      ),
    );
    this.pendingMarketUnsubscribe = teardown;
    await teardown;

    if (generation !== this.marketGeneration || signal?.aborted) {
      return;
    }

    useMarketStore.getState().setWsStatus("connecting");

    try {
      const subs = getSubscriptionClient(source);

      const [l2Sub, ctxSub] = await Promise.all([
        subs.l2Book(
          { coin },
          (raw) => {
            if (generation !== this.marketGeneration || signal?.aborted) return;
            const parsed = l2BookSchema.safeParse(raw);
            if (!parsed.success || parsed.data.coin !== coin) return;
            useMarketStore.getState().setL2Book(parsed.data, source);
          },
          {
            signal,
            onError: () => {
              if (generation === this.marketGeneration && !signal?.aborted) {
                useMarketStore.getState().setWsStatus("reconnecting");
              }
            },
          },
        ),
        subs.activeAssetCtx(
          { coin },
          (raw) => {
            if (generation !== this.marketGeneration || signal?.aborted) return;
            const parsed = activeAssetCtxEventSchema.safeParse(raw);
            if (!parsed.success || parsed.data.coin !== coin) return;
            useMarketStore.getState().updateAssetCtx(parsed.data.coin, parsed.data.ctx, source);
          },
          {
            signal,
            onError: () => {
              if (generation === this.marketGeneration && !signal?.aborted) {
                useMarketStore.getState().setWsStatus("reconnecting");
              }
            },
          },
        ),
      ]);

      if (generation !== this.marketGeneration || signal?.aborted) {
        await Promise.all([this.safeUnsubscribe(l2Sub), this.safeUnsubscribe(ctxSub)]);
        return;
      }

      this.activeL2Sub = l2Sub;
      this.activeCtxSub = ctxSub;
      useMarketStore.getState().setWsStatus("connected");
    } catch {
      if (generation === this.marketGeneration && !signal?.aborted) {
        useMarketStore.getState().setWsStatus("error");
      }
    }
  }

  /** Unsubscribes active market streams on unmount or mode/coin switch. */
  async unsubscribeActiveMarket(): Promise<void> {
    this.marketGeneration += 1;
    const prevL2 = this.activeL2Sub;
    const prevCtx = this.activeCtxSub;
    this.activeL2Sub = null;
    this.activeCtxSub = null;
    const teardown = this.pendingMarketUnsubscribe.then(() =>
      Promise.all([this.safeUnsubscribe(prevL2), this.safeUnsubscribe(prevCtx)]).then(
        () => undefined,
      ),
    );
    this.pendingMarketUnsubscribe = teardown;
    await teardown;
  }

  /**
   * Subscribes to live candlestick updates for `(coin, interval)` on `source` with strict
   * generation, `AbortSignal`, and symbol/interval checks plus serialized unsubscribe ordering
   * so rapid ticker/interval/mode switches can never race or corrupt an active chart.
   */
  async subscribeCandles(
    coin: string,
    interval: CandleInterval,
    source: HyperliquidNetwork,
    onCandle: (candle: ValidatedCandle) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const generation = ++this.candleGeneration;
    const prevCandle = this.activeCandleSub;
    this.activeCandleSub = null;

    const teardown = this.pendingCandleUnsubscribe.then(() => this.safeUnsubscribe(prevCandle));
    this.pendingCandleUnsubscribe = teardown;
    await teardown;

    if (generation !== this.candleGeneration || signal?.aborted) {
      return;
    }

    try {
      const subs = getSubscriptionClient(source);
      const sub = await subs.candle(
        { coin, interval },
        (raw) => {
          if (generation !== this.candleGeneration || signal?.aborted) return;
          const parsed = candleSchema.safeParse(raw);
          if (!parsed.success) return;
          if (parsed.data.s !== coin || parsed.data.i !== interval) return;
          onCandle(parsed.data);
        },
        { signal },
      );

      if (generation !== this.candleGeneration || signal?.aborted) {
        await this.safeUnsubscribe(sub);
        return;
      }

      this.activeCandleSub = sub;
    } catch {
      // Non-fatal: historical snapshot remains visible; chart retries on coin/interval/source change.
    }
  }

  /** Unsubscribes the live candle stream cleanly. */
  async unsubscribeCandles(): Promise<void> {
    this.candleGeneration += 1;
    const prev = this.activeCandleSub;
    this.activeCandleSub = null;
    const teardown = this.pendingCandleUnsubscribe.then(() => this.safeUnsubscribe(prev));
    this.pendingCandleUnsubscribe = teardown;
    await teardown;
  }

  /**
   * Fetches an immediate REST account snapshot strictly on the configured execution network
   * (`clearinghouseState`, `frontendOpenOrders`, `userFills`, `maxBuilderFee`).
   */
  async refreshAccountSnapshot(
    userAddress: `0x${string}`,
    expectedGeneration?: number,
  ): Promise<void> {
    const targetGen = expectedGeneration ?? this.accountGeneration;
    const config = getHyperliquidConfig();
    const info = getInfoClient(config.network);
    const { builder } = config;

    const [chResult, ordersResult, fillsResult, builderFeeResult] = await Promise.allSettled([
      info.clearinghouseState({ user: userAddress, dex: "" }),
      info.frontendOpenOrders({ user: userAddress, dex: "" }),
      info.userFills({ user: userAddress }),
      builder
        ? info.maxBuilderFee({ user: userAddress, builder: builder.address })
        : Promise.resolve(null),
    ]);

    if (targetGen !== this.accountGeneration) {
      return;
    }

    const store = useAccountStore.getState();
    if (store.address?.toLowerCase() !== userAddress.toLowerCase()) {
      return;
    }

    if (chResult.status === "fulfilled") {
      const parsed = clearinghouseStateSchema.safeParse(chResult.value);
      if (parsed.success) {
        store.setClearinghouseState(parsed.data);
      }
    }

    if (ordersResult.status === "fulfilled") {
      const parsed = frontendOpenOrdersSchema.safeParse(ordersResult.value);
      if (parsed.success) {
        store.setOpenOrders(parsed.data);
      }
    }

    if (fillsResult.status === "fulfilled") {
      const parsed = userFillsSchema.safeParse(fillsResult.value);
      if (parsed.success) {
        store.setFills(parsed.data);
      }
    }

    if (builder && builderFeeResult.status === "fulfilled" && builderFeeResult.value !== null) {
      const parsed = maxBuilderFeeSchema.safeParse(builderFeeResult.value);
      store.setApprovedMaxBuilderFee(parsed.success ? parsed.data : 0);
    } else if (!builder) {
      store.setApprovedMaxBuilderFee(null);
    }
  }

  /**
   * Bootstraps REST account snapshots and opens live core-DEX WebSocket streams strictly
   * on the configured execution network.
   */
  async subscribeAccount(userAddress: `0x${string}`): Promise<void> {
    const generation = ++this.accountGeneration;

    await this.teardownAccountSubsOnly();
    if (generation !== this.accountGeneration) {
      return;
    }

    const store = useAccountStore.getState();
    store.setAddress(userAddress);
    store.setLoadingAccount(true);
    store.setAccountError(null);

    try {
      await this.refreshAccountSnapshot(userAddress, generation);
      if (generation !== this.accountGeneration) {
        return;
      }

      const executionNetwork = getHyperliquidConfig().network;
      const subs = getSubscriptionClient(executionNetwork);
      const [chSub, ordersSub, fillsSub] = await Promise.all([
        subs.clearinghouseState({ user: userAddress, dex: "" }, (raw) => {
          if (generation !== this.accountGeneration) return;
          if (raw.dex !== "") return;
          const parsed = clearinghouseStateSchema.safeParse(raw.clearinghouseState);
          if (parsed.success) {
            useAccountStore.getState().setClearinghouseState(parsed.data);
          }
        }),
        subs.openOrders({ user: userAddress, dex: "" }, (raw) => {
          if (generation !== this.accountGeneration) return;
          if (raw.dex !== "") return;
          const parsed = frontendOpenOrdersSchema.safeParse(raw.orders);
          if (parsed.success) {
            useAccountStore.getState().setOpenOrders(parsed.data);
          }
        }),
        subs.userFills({ user: userAddress }, (raw) => {
          if (generation !== this.accountGeneration) return;
          const parsed = userFillsSchema.safeParse(raw.fills);
          if (!parsed.success) return;
          if (raw.isSnapshot) {
            useAccountStore.getState().setFills(parsed.data);
          } else {
            useAccountStore.getState().prependFills(parsed.data);
          }
        }),
      ]);

      if (generation !== this.accountGeneration) {
        await Promise.all([
          this.safeUnsubscribe(chSub),
          this.safeUnsubscribe(ordersSub),
          this.safeUnsubscribe(fillsSub),
        ]);
        return;
      }

      this.activeClearinghouseSub = chSub;
      this.activeOpenOrdersSub = ordersSub;
      this.activeFillsSub = fillsSub;
    } catch (err: unknown) {
      if (generation === this.accountGeneration) {
        useAccountStore
          .getState()
          .setAccountError(err instanceof Error ? err.message : "Failed to load account feeds.");
      }
    } finally {
      if (generation === this.accountGeneration) {
        useAccountStore.getState().setLoadingAccount(false);
      }
    }
  }

  private async teardownAccountSubsOnly(): Promise<void> {
    const prevCh = this.activeClearinghouseSub;
    const prevOrders = this.activeOpenOrdersSub;
    const prevFills = this.activeFillsSub;
    this.activeClearinghouseSub = null;
    this.activeOpenOrdersSub = null;
    this.activeFillsSub = null;
    await Promise.all([
      this.safeUnsubscribe(prevCh),
      this.safeUnsubscribe(prevOrders),
      this.safeUnsubscribe(prevFills),
    ]);
  }

  /** Immediately unsubscribes all account streams and resets account store on disconnect/change. */
  async unsubscribeAccount(): Promise<void> {
    this.accountGeneration += 1;
    await this.teardownAccountSubsOnly();
    useAccountStore.getState().resetAccount();
  }
}

/** Shared singleton WebSocket stream controller. */
export const hyperliquidWsManager = new HyperliquidWsManager();
