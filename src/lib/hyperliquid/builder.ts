import Decimal from "decimal.js";
import { isAddress } from "viem";
import { decimalToCanonicalString } from "@/lib/math/precision";
import type { BuilderFeeParam } from "@/lib/math/order-builder";

/** Hyperliquid perps builder fee minimum in tenths of a basis point (`1` = `0.001%`). */
export const MIN_PERP_BUILDER_FEE_TENTHS_BPS = 1;

/** Hyperliquid perps builder fee maximum in tenths of a basis point (`100` = `0.1%`). */
export const MAX_PERP_BUILDER_FEE_TENTHS_BPS = 100;

/** Validated startup builder code configuration. */
export interface BuilderConfig {
  /** Normalized lowercase EVM address of the builder. */
  address: `0x${string}`;
  /** Fee rate in tenths of a basis point (`1..100`, where `10` = 1 bps = `0.01%`). */
  feeTenthsBps: number;
  /** Exact percent string for `approveBuilderFee` (e.g., `"0.01%"`). */
  maxFeeRatePercent: `${string}%`;
}

/** Result of parsing startup builder code environment variables. */
export interface ParsedBuilderEnv {
  config: BuilderConfig | null;
  warning: string | null;
}

/** Decision returned before attaching `builder` to any order payload or showing the approval banner. */
export interface BuilderAttachmentDecision {
  /** Present ONLY when builder is configured, non-self, non-exit, and approved >= configured fee. */
  builderParam: BuilderFeeParam | undefined;
  /** True ONLY when builder is configured, non-self, connected, and `maxBuilderFee < configuredFee`. */
  showApprovalBanner: boolean;
  reason:
    "disabled" | "disconnected" | "exit_exempt" | "self_builder" | "approved" | "approval_needed";
}

/** Classified Hyperliquid builder error with actionable user-facing copy. */
export interface ClassifiedBuilderError {
  kind: "approval_cap_reached" | "builder_account_requirements" | "user_rejected" | "generic";
  userMessage: string;
}

/**
 * Converts a Hyperliquid builder fee in tenths of a basis point (`1..100`) into the exact
 * percent string expected by `ExchangeClient.approveBuilderFee` (e.g., `10` -> `"0.01%"`).
 *
 * Uses `Decimal` arithmetic to avoid floating-point representations like `"0.0030000000000000005%"`.
 */
export function tenthsBpsToPercentString(tenthsBps: number): `${string}%` {
  if (
    !Number.isInteger(tenthsBps) ||
    tenthsBps < MIN_PERP_BUILDER_FEE_TENTHS_BPS ||
    tenthsBps > MAX_PERP_BUILDER_FEE_TENTHS_BPS
  ) {
    throw new Error(
      `Builder fee must be an integer between ${String(MIN_PERP_BUILDER_FEE_TENTHS_BPS)} and ${String(MAX_PERP_BUILDER_FEE_TENTHS_BPS)} tenths of a bps`,
    );
  }
  // 1 tenth of a basis point = 0.001% = tenthsBps / 1000 percent
  const pct = new Decimal(tenthsBps).div(1000);
  return `${decimalToCanonicalString(pct)}%`;
}

/**
 * Validates `NEXT_PUBLIC_BUILDER_ADDRESS` and `NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS` at startup.
 * Cleanly disables builder logic (returns `{ config: null }`) whenever unset or invalid so
 * misconfiguration can never block trading.
 */
export function parseBuilderConfig(
  rawAddress: string | undefined,
  rawFeeTenthsBps: string | undefined,
): ParsedBuilderEnv {
  const trimmedAddress = rawAddress?.trim() ?? "";
  if (trimmedAddress.length === 0) {
    return { config: null, warning: null };
  }

  if (!isAddress(trimmedAddress, { strict: false })) {
    return {
      config: null,
      warning: "NEXT_PUBLIC_BUILDER_ADDRESS is not a valid EVM address; builder fees disabled.",
    };
  }

  const trimmedFee = rawFeeTenthsBps?.trim() ?? "";
  if (!/^\d+$/.test(trimmedFee)) {
    return {
      config: null,
      warning:
        "NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS must be an integer between 1 and 100; builder fees disabled.",
    };
  }

  const feeTenthsBps = Number(trimmedFee);
  if (
    !Number.isInteger(feeTenthsBps) ||
    feeTenthsBps < MIN_PERP_BUILDER_FEE_TENTHS_BPS ||
    feeTenthsBps > MAX_PERP_BUILDER_FEE_TENTHS_BPS
  ) {
    return {
      config: null,
      warning: `NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS (${trimmedFee}) exceeds Hyperliquid perps range [1, 100]; builder fees disabled.`,
    };
  }

  const normalizedAddress = trimmedAddress.toLowerCase() as `0x${string}`;
  return {
    config: {
      address: normalizedAddress,
      feeTenthsBps,
      maxFeeRatePercent: tenthsBpsToPercentString(feeTenthsBps),
    },
    warning: null,
  };
}

/**
 * Returns true when the connected wallet matches the configured builder address (case-insensitive).
 * Hyperliquid does not allow or require charging builder fees to oneself, so `builder` is auto-omitted.
 */
export function isSelfBuilder(
  connectedAddress: string | undefined,
  builderAddress: string | undefined,
): boolean {
  if (!connectedAddress || !builderAddress) {
    return false;
  }
  return connectedAddress.trim().toLowerCase() === builderAddress.trim().toLowerCase();
}

/**
 * Evaluates whether `builder: { b, f }` may be attached to an order and whether the non-blocking
 * 1-click Builder Fee Approval banner should be displayed.
 *
 * Safety invariants:
 * - Never attaches or blocks on exit/cancel actions (`reduceOnly`, TP/SL, Position Close, Cancel).
 * - Auto-omits and hides banner when connected wallet matches builder address.
 * - Attaches ONLY when `info.maxBuilderFee >= configuredFeeTenthsBps`; gracefully omits otherwise.
 */
export function evaluateBuilderAttachment(params: {
  builderConfig: BuilderConfig | null;
  connectedAddress: string | undefined;
  approvedMaxFeeTenthsBps: number | null;
  isExitOrCancelAction: boolean;
}): BuilderAttachmentDecision {
  if (params.isExitOrCancelAction) {
    return {
      builderParam: undefined,
      showApprovalBanner: false,
      reason: "exit_exempt",
    };
  }

  if (params.builderConfig === null) {
    return {
      builderParam: undefined,
      showApprovalBanner: false,
      reason: "disabled",
    };
  }

  if (!params.connectedAddress) {
    return {
      builderParam: undefined,
      showApprovalBanner: false,
      reason: "disconnected",
    };
  }

  if (isSelfBuilder(params.connectedAddress, params.builderConfig.address)) {
    return {
      builderParam: undefined,
      showApprovalBanner: false,
      reason: "self_builder",
    };
  }

  if (
    params.approvedMaxFeeTenthsBps !== null &&
    params.approvedMaxFeeTenthsBps >= params.builderConfig.feeTenthsBps
  ) {
    return {
      builderParam: {
        b: params.builderConfig.address,
        f: params.builderConfig.feeTenthsBps,
      },
      showApprovalBanner: false,
      reason: "approved",
    };
  }

  return {
    builderParam: undefined,
    showApprovalBanner: true,
    reason: "approval_needed",
  };
}

/**
 * Maps raw Hyperliquid / wallet errors from `approveBuilderFee` or builder-tagged orders
 * into actionable guidance, explicitly covering Hyperliquid's 10-approval wallet cap and
 * builder-account equity/mode requirements (100 USDC perps equity / standard account mode).
 */
export function classifyBuilderError(err: unknown): ClassifiedBuilderError {
  const rawMessage =
    err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown error";
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes("user rejected") ||
    lower.includes("user denied") ||
    lower.includes("rejected the request") ||
    lower.includes("action_rejected")
  ) {
    return {
      kind: "user_rejected",
      userMessage:
        "Signature cancelled in wallet. You can continue trading normally without builder fee approval.",
    };
  }

  if (
    lower.includes("100 usdc") ||
    lower.includes("builder account") ||
    lower.includes("builder equity") ||
    lower.includes("standard account") ||
    lower.includes("unified account") ||
    lower.includes("builder must have") ||
    lower.includes("insufficient builder")
  ) {
    return {
      kind: "builder_account_requirements",
      userMessage:
        "Builder account does not currently meet Hyperliquid requirements (at least 100 USDC in perps equity on a standard account mode). Your trades remain unaffected and will execute without builder fees.",
    };
  }

  if (
    (/\b10\b/.test(lower) && lower.includes("builder")) ||
    lower.includes("max approved builders") ||
    lower.includes("maximum number of approved builders") ||
    lower.includes("too many approved builders") ||
    lower.includes("too many builders")
  ) {
    return {
      kind: "approval_cap_reached",
      userMessage:
        "Wallet reached Hyperliquid's 10 approved builders cap. Revoke an unused builder approval (approve 0%) on Hyperliquid to add this builder, or continue trading without builder fees.",
    };
  }

  return {
    kind: "generic",
    userMessage: `Builder fee approval failed (${rawMessage}). Trading remains unblocked and orders will submit without builder fees.`,
  };
}
