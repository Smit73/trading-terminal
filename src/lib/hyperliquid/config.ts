import { z } from "zod";
import { parseBuilderConfig, type BuilderConfig } from "./builder";

/** Hyperliquid network identifier (`testnet` default; `mainnet` opt-in). */
export type HyperliquidNetwork = "testnet" | "mainnet";

/** Startup-validated Hyperliquid network and optional builder configuration. */
export interface HyperliquidAppConfig {
  network: HyperliquidNetwork;
  isTestnet: boolean;
  httpUrl: string;
  wsUrl: string;
  builder: BuilderConfig | null;
  builderConfigWarning: string | null;
}

const networkEnvSchema = z.string().optional();

/**
 * Parses Hyperliquid runtime configuration from raw environment strings with Zod validation.
 * Always defaults to **Hyperliquid Testnet** unless `NEXT_PUBLIC_HL_NETWORK=mainnet`.
 */
export function parseHyperliquidConfig(env: {
  NEXT_PUBLIC_HL_NETWORK?: string;
  NEXT_PUBLIC_BUILDER_ADDRESS?: string;
  NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS?: string;
}): HyperliquidAppConfig {
  const rawNetwork = networkEnvSchema.parse(env.NEXT_PUBLIC_HL_NETWORK);
  const isMainnet = rawNetwork?.trim().toLowerCase() === "mainnet";
  const network: HyperliquidNetwork = isMainnet ? "mainnet" : "testnet";
  const isTestnet = !isMainnet;

  const parsedBuilder = parseBuilderConfig(
    env.NEXT_PUBLIC_BUILDER_ADDRESS,
    env.NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS,
  );

  return {
    network,
    isTestnet,
    httpUrl: isMainnet ? "https://api.hyperliquid.xyz" : "https://api.hyperliquid-testnet.xyz",
    wsUrl: isMainnet ? "wss://api.hyperliquid.xyz/ws" : "wss://api.hyperliquid-testnet.xyz/ws",
    builder: parsedBuilder.config,
    builderConfigWarning: parsedBuilder.warning,
  };
}

let cachedConfig: HyperliquidAppConfig | null = null;

/**
 * Returns the memoized application configuration using static `process.env.NEXT_PUBLIC_*`
 * references required for Next.js client bundle inlining.
 */
export function getHyperliquidConfig(): HyperliquidAppConfig {
  if (cachedConfig === null) {
    cachedConfig = parseHyperliquidConfig({
      NEXT_PUBLIC_HL_NETWORK: process.env.NEXT_PUBLIC_HL_NETWORK,
      NEXT_PUBLIC_BUILDER_ADDRESS: process.env.NEXT_PUBLIC_BUILDER_ADDRESS,
      NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS: process.env.NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS,
    });
  }
  return cachedConfig;
}
