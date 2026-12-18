import { describe, expect, it } from "vitest";
import {
  classifyBuilderError,
  evaluateBuilderAttachment,
  isSelfBuilder,
  parseBuilderConfig,
  tenthsBpsToPercentString,
} from "../builder";
import { parseHyperliquidConfig } from "../config";

const VALID_BUILDER = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const OTHER_WALLET = "0x1111111111111111111111111111111111111111";

describe("Hyperliquid config & builder fee safety", () => {
  it("defaults network to Testnet unless NEXT_PUBLIC_HL_NETWORK=mainnet", () => {
    const def = parseHyperliquidConfig({});
    expect(def.network).toBe("testnet");
    expect(def.isTestnet).toBe(true);
    expect(def.httpUrl).toBe("https://api.hyperliquid-testnet.xyz");
    expect(def.wsUrl).toBe("wss://api.hyperliquid-testnet.xyz/ws");

    const mainnet = parseHyperliquidConfig({ NEXT_PUBLIC_HL_NETWORK: "mainnet" });
    expect(mainnet.network).toBe("mainnet");
    expect(mainnet.isTestnet).toBe(false);
    expect(mainnet.httpUrl).toBe("https://api.hyperliquid.xyz");
    expect(mainnet.wsUrl).toBe("wss://api.hyperliquid.xyz/ws");
  });

  it("converts tenths of a basis point into exact approveBuilderFee percent strings", () => {
    expect(tenthsBpsToPercentString(1)).toBe("0.001%");
    expect(tenthsBpsToPercentString(10)).toBe("0.01%");
    expect(tenthsBpsToPercentString(25)).toBe("0.025%");
    expect(tenthsBpsToPercentString(100)).toBe("0.1%");

    expect(() => tenthsBpsToPercentString(0)).toThrow();
    expect(() => tenthsBpsToPercentString(101)).toThrow();
    expect(() => tenthsBpsToPercentString(10.5)).toThrow();
  });

  it("validates builder address and fee at startup and cleanly disables when unset or invalid", () => {
    expect(parseBuilderConfig("", "10")).toEqual({ config: null, warning: null });
    expect(parseBuilderConfig("not-an-address", "10").config).toBeNull();
    expect(parseBuilderConfig(VALID_BUILDER, "0").config).toBeNull();
    expect(parseBuilderConfig(VALID_BUILDER, "101").config).toBeNull();
    expect(parseBuilderConfig(VALID_BUILDER, "10.5").config).toBeNull();

    const valid = parseBuilderConfig(VALID_BUILDER, "10");
    expect(valid.warning).toBeNull();
    expect(valid.config).toEqual({
      address: VALID_BUILDER.toLowerCase(),
      feeTenthsBps: 10,
      maxFeeRatePercent: "0.01%",
    });
  });

  it("gates builder attachment strictly on maxBuilderFee >= configuredFeeTenthsBps", () => {
    const builderConfig = parseBuilderConfig(VALID_BUILDER, "10").config;

    // Insufficient approval -> non-blocking banner, gracefully omit builder
    const unapproved = evaluateBuilderAttachment({
      builderConfig,
      connectedAddress: OTHER_WALLET,
      approvedMaxFeeTenthsBps: 5,
      isExitOrCancelAction: false,
    });
    expect(unapproved.builderParam).toBeUndefined();
    expect(unapproved.showApprovalBanner).toBe(true);
    expect(unapproved.reason).toBe("approval_needed");

    // Exact or higher approval -> attach builder, hide banner
    const approved = evaluateBuilderAttachment({
      builderConfig,
      connectedAddress: OTHER_WALLET,
      approvedMaxFeeTenthsBps: 10,
      isExitOrCancelAction: false,
    });
    expect(approved.builderParam).toEqual({
      b: VALID_BUILDER.toLowerCase(),
      f: 10,
    });
    expect(approved.showApprovalBanner).toBe(false);
    expect(approved.reason).toBe("approved");
  });

  it("auto-omits builder and hides banner when connected wallet matches builder address (case-insensitive)", () => {
    const builderConfig = parseBuilderConfig(VALID_BUILDER, "10").config;
    expect(isSelfBuilder(VALID_BUILDER.toUpperCase(), VALID_BUILDER.toLowerCase())).toBe(true);

    const decision = evaluateBuilderAttachment({
      builderConfig,
      connectedAddress: VALID_BUILDER.toUpperCase(),
      approvedMaxFeeTenthsBps: 0,
      isExitOrCancelAction: false,
    });
    expect(decision.builderParam).toBeUndefined();
    expect(decision.showApprovalBanner).toBe(false);
    expect(decision.reason).toBe("self_builder");
  });

  it("never attaches or blocks on exit/cancel/reduceOnly actions", () => {
    const builderConfig = parseBuilderConfig(VALID_BUILDER, "10").config;
    const exitDecision = evaluateBuilderAttachment({
      builderConfig,
      connectedAddress: OTHER_WALLET,
      approvedMaxFeeTenthsBps: 0,
      isExitOrCancelAction: true,
    });
    expect(exitDecision.builderParam).toBeUndefined();
    expect(exitDecision.showApprovalBanner).toBe(false);
    expect(exitDecision.reason).toBe("exit_exempt");
  });

  it("classifies Hyperliquid 10-approval wallet cap and builder equity/account-mode errors clearly", () => {
    const capErr = classifyBuilderError(new Error("User already has 10 approved builders"));
    expect(capErr.kind).toBe("approval_cap_reached");
    expect(capErr.userMessage).toContain("10 approved builders");

    const equityErr = classifyBuilderError(
      new Error("Builder must have at least 100 USDC in perps account"),
    );
    expect(equityErr.kind).toBe("builder_account_requirements");
    expect(equityErr.userMessage).toContain("100 USDC");

    const rejectedErr = classifyBuilderError(new Error("User rejected the request."));
    expect(rejectedErr.kind).toBe("user_rejected");
  });
});
