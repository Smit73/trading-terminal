import { z } from "zod";
import { parseBuilderConfig, type BuilderConfig } from "./builder";

/** Hyperliquid network identifier (`testnet` default; `mainnet` opt-in). */
export type HyperliquidNetwork = "testnet" | "mainnet";

/** Startup-validated Hyperliquid network, demo default, and optional builder configuration. */
export interface HyperliquidAppConfig {
  network: HyperliquidNetwork;
  isTestnet: boolean;
  httpUrl: string;
  wsUrl: string;
  defaultDemoMode: boolean;
  builder: BuilderConfig | null;
  builderConfigWarning: string | null;
}

const optionalEnvStringSchema = z.string().optional();

function parseBooleanFlag(raw: string | undefined): boolean {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

/**
 * Resolves whether Paper Demo Mode should auto-activate on initial page load.
 *
 * Precedence:
 * 1. Explicit URL query param `?demo=1` / `?demo=true` enables Demo Mode;
 *    `?demo=0` / `?demo=false` disables it (even if `NEXT_PUBLIC_DEFAULT_DEMO_MODE=true`).
 * 2. Otherwise falls back to `defaultDemoMode` (`false` locally so Testnet remains default).
 */
export function shouldAutoEnableDemoMode(params: {
  search: string;
  defaultDemoMode: boolean;
}): boolean {
  const query = new URLSearchParams(params.search);
  const demoParam = query.get("demo")?.trim().toLowerCase();
  if (demoParam === "1" || demoParam === "true") {
    return true;
  }
  if (demoParam === "0" || demoParam === "false") {
    return false;
  }
  return params.defaultDemoMode;
}

/**
 * Parses Hyperliquid runtime configuration from raw environment strings with Zod validation.
 * Always defaults to **Hyperliquid Testnet** unless `NEXT_PUBLIC_HL_NETWORK=mainnet`,
 * and defaults `defaultDemoMode` to `false`.
 */
export function parseHyperliquidConfig(env: {
  NEXT_PUBLIC_HL_NETWORK?: string;
  NEXT_PUBLIC_BUILDER_ADDRESS?: string;
  NEXT_PUBLIC_BUILDER_FEE_TENTHS_BPS?: string;
  NEXT_PUBLIC_DEFAULT_DEMO_MODE?: string;
}): HyperliquidAppConfig {
  const rawNetwork = optionalEnvStringSchema.parse(env.NEXT_PUBLIC_HL_NETWORK);
  const rawDefaultDemo = optionalEnvStringSchema.parse(env.NEXT_PUBLIC_DEFAULT_DEMO_MODE);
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
    defaultDemoMode: parseBooleanFlag(rawDefaultDemo),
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
      NEXT_PUBLIC_DEFAULT_DEMO_MODE: process.env.NEXT_PUBLIC_DEFAULT_DEMO_MODE,
    });
  }
  return cachedConfig;
}
