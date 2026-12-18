import type { OrderExecutionAnalysis } from "@/lib/math/order-builder";
import type { PublicSessionAgentMetadata } from "@/lib/wallet/session-agent";
import { useDemoStore } from "@/stores/demo-store";
import { useMarketStore } from "@/stores/market-store";
import { useTicketStore } from "@/stores/ticket-store";
import type {
  ApproveAgentExecutionRequest,
  ApproveBuilderFeeExecutionRequest,
  CancelOrderExecutionRequest,
  ClosePositionExecutionRequest,
  PlaceOrderExecutionRequest,
  TradingExecutionAdapter,
  UpdateLeverageExecutionRequest,
} from "./adapter";

/** Error thrown if any wallet-signature approval is ever attempted during Paper Demo Mode. */
export const DEMO_WALLET_APPROVAL_DISABLED_ERROR =
  "Wallet signatures and protocol approvals are disabled in Paper Demo Mode.";

/**
 * Client-side {@link TradingExecutionAdapter} powering `$10,000` Paper Demo Mode against
 * live read-only Hyperliquid Mainnet market feeds.
 *
 * Security guarantee: Zero wallet providers, zero private keys, and zero `ExchangeClient`
 * calls are ever instantiated or invoked while Demo Mode is active.
 */
export function createDemoTradingAdapter(): TradingExecutionAdapter {
  function resolveQuoteForCoin(coin: string) {
    const marketState = useMarketStore.getState();
    const market = marketState.byCoin[coin];
    const ctx = marketState.contextsByCoin[coin];
    if (!market || !ctx) {
      throw new Error(`Live Mainnet quote unavailable for ${coin}-PERP.`);
    }

    const isActiveBook = marketState.l2Book?.coin === coin;
    const bestBidPx = isActiveBook ? marketState.l2Book?.levels[0][0]?.px : undefined;
    const bestAskPx = isActiveBook ? marketState.l2Book?.levels[1][0]?.px : undefined;

    return {
      quote: {
        coin: market.coin,
        assetIndex: market.assetIndex,
        szDecimals: market.szDecimals,
        maxLeverage: market.maxLeverage,
        onlyIsolated: market.onlyIsolated,
        markPx: ctx.markPx,
        bestBidPx,
        bestAskPx,
      },
      contextsByCoin: marketState.contextsByCoin,
    };
  }

  return {
    mode: "demo",
    isReadOnlyMarketData: false,

    async placeOrder(request: PlaceOrderExecutionRequest): Promise<OrderExecutionAnalysis> {
      const { quote, contextsByCoin } = resolveQuoteForCoin(request.coin);
      // Keep paper engine leverage/margin mode aligned with Order Ticket controls before opening.
      const ticket = useTicketStore.getState();
      useDemoStore.getState().updateLeverage({
        coin: quote.coin,
        isCross: ticket.marginMode === "cross",
        leverage: ticket.leverage,
        onlyIsolated: quote.onlyIsolated,
        maxLeverage: quote.maxLeverage,
      });
      return useDemoStore.getState().placeOrder({
        payload: request.payload,
        quote,
        contextsByCoin,
      });
    },

    async cancelOrder(request: CancelOrderExecutionRequest): Promise<void> {
      useDemoStore.getState().cancelOrder(request.oid);
    },

    async closePosition(request: ClosePositionExecutionRequest): Promise<OrderExecutionAnalysis> {
      const { quote, contextsByCoin } = resolveQuoteForCoin(request.coin);
      return useDemoStore.getState().placeOrder({
        payload: request.payload,
        quote,
        contextsByCoin,
      });
    },

    async updateLeverage(request: UpdateLeverageExecutionRequest): Promise<void> {
      const market = useMarketStore.getState().byCoin[request.coin];
      useDemoStore.getState().updateLeverage({
        coin: request.coin,
        isCross: request.isCross,
        leverage: request.leverage,
        onlyIsolated: market?.onlyIsolated ?? false,
        maxLeverage: market?.maxLeverage ?? 20,
      });
    },

    async approveSessionAgent(
      _request: ApproveAgentExecutionRequest,
    ): Promise<PublicSessionAgentMetadata> {
      throw new Error(DEMO_WALLET_APPROVAL_DISABLED_ERROR);
    },

    async approveBuilderFee(_request: ApproveBuilderFeeExecutionRequest): Promise<number> {
      throw new Error(DEMO_WALLET_APPROVAL_DISABLED_ERROR);
    },
  };
}
