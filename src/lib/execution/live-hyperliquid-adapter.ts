import type { AbstractViemJsonRpcAccount } from "@nktkas/hyperliquid/signing";
import type { WalletClient } from "viem";
import { classifyBuilderError } from "@/lib/hyperliquid/builder";
import { createL1ExchangeClient, createMainWalletExchangeClient } from "@/lib/hyperliquid/clients";
import { extractOrderStatuses } from "@/lib/hyperliquid/schemas";
import {
  analyzeOrderExecutionStatuses,
  type OrderExecutionAnalysis,
} from "@/lib/math/order-builder";
import { sessionAgentManager } from "@/lib/wallet/session-agent";
import type {
  ApproveAgentExecutionRequest,
  ApproveBuilderFeeExecutionRequest,
  CancelOrderExecutionRequest,
  ClosePositionExecutionRequest,
  PlaceOrderExecutionRequest,
  TradingExecutionAdapter,
  UpdateLeverageExecutionRequest,
} from "./adapter";

/**
 * Adapts a connected viem `WalletClient` (from Wagmi `useWalletClient`) into `@nktkas/hyperliquid`'s
 * `AbstractViemJsonRpcAccount` interface strictly without `any`, delegating signing exclusively
 * to the user's injected EIP-6963 wallet provider.
 */
export function wrapMainWalletClient(walletClient: WalletClient): AbstractViemJsonRpcAccount {
  const account = walletClient.account;
  if (!account) {
    throw new Error("Connected wallet has no active account.");
  }

  return {
    getAddresses: async () => {
      const addresses = await walletClient.getAddresses();
      return addresses.length > 0 ? addresses : [account.address];
    },
    getChainId: async () => {
      return walletClient.getChainId();
    },
    signTypedData: async (params) => {
      return walletClient.signTypedData({
        account,
        domain: params.domain,
        types: params.types,
        primaryType: params.primaryType,
        message: params.message,
      });
    },
  };
}

/**
 * Creates the live Hyperliquid implementation of {@link TradingExecutionAdapter}.
 *
 * Signing routing:
 * - L1 actions (`placeOrder`, `cancelOrder`, `closePosition`, `updateLeverage`): use the
 *   ephemeral in-memory Session Agent signer when active (with `expiresAfter: +60s`),
 *   falling back cleanly to the connected main wallet when 1-click session is inactive.
 * - High-privilege EIP-712 user-signed actions (`approveSessionAgent`, `approveBuilderFee`):
 *   ALWAYS require the connected main wallet—never an agent wallet.
 */
/** Error thrown when any trading mutation is attempted during Read-Only Mainnet Market Data viewing. */
export const READ_ONLY_MAINNET_ERROR =
  "Order execution is hard-disabled in Mainnet Data (View Only) mode to prevent mixing Testnet and Mainnet asset indices. Switch back to Testnet Trading to submit orders.";

export function createLiveHyperliquidAdapter(deps: {
  connectedAddress: `0x${string}` | undefined;
  walletClient: WalletClient | undefined;
  isReadOnlyMarketData: boolean;
  onRefreshAccount: () => Promise<void>;
}): TradingExecutionAdapter {
  function assertExecutionAllowed(): void {
    if (deps.isReadOnlyMarketData) {
      throw new Error(READ_ONLY_MAINNET_ERROR);
    }
  }

  function requireMainWallet(): AbstractViemJsonRpcAccount {
    if (!deps.connectedAddress || !deps.walletClient) {
      throw new Error("Connect your wallet to sign this action.");
    }
    return wrapMainWalletClient(deps.walletClient);
  }

  function resolveL1Signer() {
    if (!deps.connectedAddress) {
      throw new Error("Connect your wallet to trade.");
    }
    const agentSigner = sessionAgentManager.getActiveSignerForOwner(deps.connectedAddress);
    if (agentSigner !== null) {
      return agentSigner;
    }
    return requireMainWallet();
  }

  async function executeOrderSubmission(params: {
    payload: PlaceOrderExecutionRequest["payload"];
    requestedEntrySize: string;
    isIocEntry: boolean;
    expectedChildCount: number;
  }): Promise<OrderExecutionAnalysis> {
    const client = createL1ExchangeClient(resolveL1Signer());
    const isNormalTpsl = params.payload.grouping === "normalTpsl";

    try {
      const response = await client.order({
        orders: params.payload.orders,
        grouping: params.payload.grouping,
        ...(params.payload.builder ? { builder: params.payload.builder } : {}),
      });

      const statuses = extractOrderStatuses(response) ?? [];
      const analysis = analyzeOrderExecutionStatuses({
        requestedEntrySize: params.requestedEntrySize,
        isNormalTpsl,
        isIocEntry: params.isIocEntry,
        expectedChildCount: params.expectedChildCount,
        statuses,
      });

      void deps.onRefreshAccount();
      return analysis;
    } catch (err: unknown) {
      // Critical safety path: `@nktkas/hyperliquid` throws `ApiRequestError` whenever ANY leg
      // in a bulk `normalTpsl` order returns `{ error }`. Inspect the embedded raw `statuses`
      // so we STILL detect and alert if leg 0 partially/fully filled without TP/SL protection!
      const embeddedStatuses = extractOrderStatuses(err);
      if (embeddedStatuses !== null && embeddedStatuses.length > 0) {
        const analysis = analyzeOrderExecutionStatuses({
          requestedEntrySize: params.requestedEntrySize,
          isNormalTpsl,
          isIocEntry: params.isIocEntry,
          expectedChildCount: params.expectedChildCount,
          statuses: embeddedStatuses,
        });
        void deps.onRefreshAccount();
        if (analysis.unprotectedPosition) {
          return analysis;
        }
        throw new Error(analysis.summary);
      }

      if (params.payload.builder) {
        const classified = classifyBuilderError(err);
        if (classified.kind !== "generic") {
          throw new Error(classified.userMessage);
        }
      }

      throw err instanceof Error ? err : new Error("Order submission failed.");
    }
  }

  return {
    mode: "live",
    isReadOnlyMarketData: deps.isReadOnlyMarketData,

    async placeOrder(request: PlaceOrderExecutionRequest): Promise<OrderExecutionAnalysis> {
      assertExecutionAllowed();
      return executeOrderSubmission({
        payload: request.payload,
        requestedEntrySize: request.requestedEntrySize,
        isIocEntry: request.isIocEntry,
        expectedChildCount: request.expectedChildCount,
      });
    },

    async cancelOrder(request: CancelOrderExecutionRequest): Promise<void> {
      assertExecutionAllowed();
      const client = createL1ExchangeClient(resolveL1Signer());
      await client.cancel({
        cancels: [{ a: request.assetIndex, o: request.oid }],
      });
      void deps.onRefreshAccount();
    },

    async closePosition(request: ClosePositionExecutionRequest): Promise<OrderExecutionAnalysis> {
      assertExecutionAllowed();
      // Exits never attach builder and never allow builder state to block execution.
      return executeOrderSubmission({
        payload: request.payload,
        requestedEntrySize: request.closeSize,
        isIocEntry: true,
        expectedChildCount: 0,
      });
    },

    async updateLeverage(request: UpdateLeverageExecutionRequest): Promise<void> {
      assertExecutionAllowed();
      const client = createL1ExchangeClient(resolveL1Signer());
      await client.updateLeverage({
        asset: request.assetIndex,
        isCross: request.isCross,
        leverage: request.leverage,
      });
      void deps.onRefreshAccount();
    },

    async approveSessionAgent(request: ApproveAgentExecutionRequest) {
      if (!deps.connectedAddress) {
        throw new Error("Connect your main wallet before approving a session agent.");
      }
      // Strictly main wallet — never an agent signer.
      const mainClient = createMainWalletExchangeClient(requireMainWallet());
      await mainClient.approveAgent({
        agentAddress: request.metadata.agentAddress,
        agentName: request.metadata.agentName,
      });
      return sessionAgentManager.activatePendingSession(
        request.metadata.agentAddress,
        deps.connectedAddress,
      );
    },

    async approveBuilderFee(request: ApproveBuilderFeeExecutionRequest): Promise<number> {
      // Strictly main wallet — never an agent signer.
      const mainClient = createMainWalletExchangeClient(requireMainWallet());
      try {
        await mainClient.approveBuilderFee({
          builder: request.builderAddress,
          maxFeeRate: request.maxFeeRatePercent,
        });
        void deps.onRefreshAccount();
        return request.feeTenthsBps;
      } catch (err: unknown) {
        const classified = classifyBuilderError(err);
        throw new Error(classified.userMessage);
      }
    },
  };
}
