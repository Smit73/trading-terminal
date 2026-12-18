import type { OrderExecutionAnalysis, PerpOrderSubmission } from "@/lib/math/order-builder";
import type { PublicSessionAgentMetadata } from "@/lib/wallet/session-agent";

/** Request payload for submitting a validated perpetual order through the execution adapter. */
export interface PlaceOrderExecutionRequest {
  coin: string;
  payload: PerpOrderSubmission;
  requestedEntrySize: string;
  isIocEntry: boolean;
  expectedChildCount: number;
}

/** Request payload for canceling a resting or trigger order. */
export interface CancelOrderExecutionRequest {
  assetIndex: number;
  coin: string;
  oid: number;
}

/** Request payload for 1-click reduce-only Position Close. */
export interface ClosePositionExecutionRequest {
  coin: string;
  payload: PerpOrderSubmission;
  closeSize: string;
}

/** Request payload for updating Cross/Isolated margin mode and leverage on an asset. */
export interface UpdateLeverageExecutionRequest {
  assetIndex: number;
  coin: string;
  isCross: boolean;
  leverage: number;
}

/** Request payload for main-wallet `approveAgent` confirmation. */
export interface ApproveAgentExecutionRequest {
  metadata: PublicSessionAgentMetadata;
}

/** Request payload for main-wallet `approveBuilderFee` confirmation. */
export interface ApproveBuilderFeeExecutionRequest {
  builderAddress: `0x${string}`;
  feeTenthsBps: number;
  maxFeeRatePercent: `${string}%`;
}

/**
 * Clean execution boundary isolating all state-mutating trading actions from React UI components.
 *
 * Allows swapping the live Hyperliquid adapter for a future client-side Portfolio Demo Mode
 * simulator (Phase 5) without refactoring OrderTicket, AccountDrawer, or TopBar components.
 */
export interface TradingExecutionAdapter {
  readonly mode: "live" | "demo";
  /** True when Read-Only Mainnet Market Data view mode is active (all mutations hard-disabled). */
  readonly isReadOnlyMarketData: boolean;
  placeOrder(request: PlaceOrderExecutionRequest): Promise<OrderExecutionAnalysis>;
  cancelOrder(request: CancelOrderExecutionRequest): Promise<void>;
  closePosition(request: ClosePositionExecutionRequest): Promise<OrderExecutionAnalysis>;
  updateLeverage(request: UpdateLeverageExecutionRequest): Promise<void>;
  approveSessionAgent(request: ApproveAgentExecutionRequest): Promise<PublicSessionAgentMetadata>;
  approveBuilderFee(request: ApproveBuilderFeeExecutionRequest): Promise<number>;
}
