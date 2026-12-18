import Decimal from "decimal.js";
import { parseDecimal } from "@/lib/math/precision";
import type { ValidatedPerpAssetCtx, ValidatedPerpUniverseEntry } from "./schemas";

/** Core perpetual markets pinned at the top of the Market Selector. */
export const PINNED_COINS = ["BTC", "ETH", "SOL"] as const;

/** Normalized core Hyperliquid perpetual market descriptor preserving raw protocol asset index. */
export interface CorePerpMarket {
  /**
   * Original index in `meta.universe` BEFORE any filtering.
   * Always passed as `a` in order payloads and `asset` in `updateLeverage` / `cancel`.
   */
  assetIndex: number;
  /** Protocol coin symbol (e.g., `"BTC"`, `"ETH"`, `"SOL"`). */
  coin: string;
  /** Terminal display label (e.g., `"BTC-PERP"`). */
  displaySymbol: string;
  /** Lot size decimal precision. */
  szDecimals: number;
  /** Maximum allowed leverage for this market. */
  maxLeverage: number;
  /** True when Hyperliquid forbids cross margin on this asset (`onlyIsolated` or `strictIsolated`/`noCross`). */
  onlyIsolated: boolean;
  /** True when the market is one of the pinned top markets (`BTC`, `ETH`, `SOL`). */
  isPinned: boolean;
}

/** Indexed core perpetual universe ready for Zustand storage and selector search. */
export interface CorePerpUniverse {
  /** Active, tradable core markets ordered with BTC/ETH/SOL pinned first, then 24h volume desc. */
  markets: CorePerpMarket[];
  /** Lookup map keyed by coin symbol (`"BTC"`). */
  byCoin: Record<string, CorePerpMarket>;
  /** Lookup map keyed by original protocol `meta.universe` asset index. */
  byAssetIndex: Record<number, CorePerpMarket>;
  /** Live asset contexts keyed by coin symbol (`"BTC"`). */
  contextsByCoin: Record<string, ValidatedPerpAssetCtx>;
}

const PINNED_RANK: Record<string, number> = {
  BTC: 0,
  ETH: 1,
  SOL: 2,
};

/**
 * Builds the core Hyperliquid perpetuals universe from `metaAndAssetCtxs`.
 *
 * Critical safety invariants:
 * 1. Captures each asset's original `meta.universe` index (`rawIndex`) **before** filtering
 *    out `isDelisted: true` markets so order routing can never suffer an off-by-one asset ID bug.
 * 2. Scopes strictly to the core Hyperliquid perp DEX (excludes any colon-namespaced HIP-3
 *    markets such as `"xyz:BTC"` if ever present).
 * 3. Normalizes `onlyIsolated` across both legacy `onlyIsolated: true` and newer `marginMode`
 *    constraints (`"strictIsolated"` / `"noCross"`).
 */
export function buildCorePerpUniverse(
  universe: ReadonlyArray<ValidatedPerpUniverseEntry>,
  assetCtxs: ReadonlyArray<ValidatedPerpAssetCtx>,
): CorePerpUniverse {
  const markets: CorePerpMarket[] = [];
  const byCoin: Record<string, CorePerpMarket> = {};
  const byAssetIndex: Record<number, CorePerpMarket> = {};
  const contextsByCoin: Record<string, ValidatedPerpAssetCtx> = {};

  for (let rawIndex = 0; rawIndex < universe.length; rawIndex += 1) {
    const entry = universe[rawIndex];
    if (!entry) {
      continue;
    }

    // Preserve rawIndex before filtering out delisted markets or non-core HIP-3 DEX tickers.
    if (entry.isDelisted === true || entry.name.includes(":")) {
      continue;
    }

    const ctx = assetCtxs[rawIndex];
    const onlyIsolated =
      entry.onlyIsolated === true ||
      entry.marginMode === "strictIsolated" ||
      entry.marginMode === "noCross";

    const market: CorePerpMarket = {
      assetIndex: rawIndex,
      coin: entry.name,
      displaySymbol: `${entry.name}-PERP`,
      szDecimals: entry.szDecimals,
      maxLeverage: entry.maxLeverage,
      onlyIsolated,
      isPinned: entry.name in PINNED_RANK,
    };

    markets.push(market);
    byCoin[market.coin] = market;
    byAssetIndex[market.assetIndex] = market;

    if (ctx) {
      contextsByCoin[market.coin] = ctx;
    }
  }

  markets.sort((a, b) => {
    const rankA = PINNED_RANK[a.coin];
    const rankB = PINNED_RANK[b.coin];
    if (rankA !== undefined && rankB !== undefined) {
      return rankA - rankB;
    }
    if (rankA !== undefined) {
      return -1;
    }
    if (rankB !== undefined) {
      return 1;
    }
    const volA = parseDecimal(contextsByCoin[a.coin]?.dayNtlVlm ?? "0") ?? new Decimal(0);
    const volB = parseDecimal(contextsByCoin[b.coin]?.dayNtlVlm ?? "0") ?? new Decimal(0);
    const cmp = volB.comparedTo(volA);
    if (cmp !== 0) {
      return cmp;
    }
    return a.coin.localeCompare(b.coin);
  });

  return {
    markets,
    byCoin,
    byAssetIndex,
    contextsByCoin,
  };
}

/**
 * Filters active core perpetual markets by user search query while keeping pinned markets
 * prioritized when the query is empty.
 */
export function filterCorePerpMarkets(
  markets: ReadonlyArray<CorePerpMarket>,
  query: string,
): CorePerpMarket[] {
  const normalized = query.trim().toUpperCase();
  if (normalized.length === 0) {
    return [...markets];
  }
  return markets.filter(
    (m) =>
      m.coin.toUpperCase().includes(normalized) ||
      m.displaySymbol.toUpperCase().includes(normalized),
  );
}
