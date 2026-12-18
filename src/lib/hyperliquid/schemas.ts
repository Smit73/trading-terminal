import { z } from "zod";

/** Supported candlestick chart intervals in the v1 terminal (`1m` through `1d`). */
export const CANDLE_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;

/** Valid chart timeframe interval union. */
export type CandleInterval = (typeof CANDLE_INTERVALS)[number];

/** Zod schema for a single `meta.universe` perpetual entry. */
export const perpUniverseEntrySchema = z.object({
  name: z.string().min(1),
  szDecimals: z.number().int().min(0).max(8),
  maxLeverage: z.number().int().positive(),
  onlyIsolated: z.boolean().optional(),
  isDelisted: z.boolean().optional(),
  marginMode: z.enum(["strictIsolated", "noCross"]).optional(),
});

/** Zod schema for a single perpetual asset context entry. */
export const perpAssetCtxSchema = z.object({
  prevDayPx: z.string(),
  dayNtlVlm: z.string(),
  markPx: z.string(),
  midPx: z.string().nullable().optional(),
  funding: z.string(),
  openInterest: z.string(),
  oraclePx: z.string(),
  dayBaseVlm: z.string().optional(),
});

/** Zod schema for the `[meta, assetCtxs]` tuple from `info.metaAndAssetCtxs()`. */
export const metaAndAssetCtxsSchema = z.tuple([
  z.object({
    universe: z.array(perpUniverseEntrySchema),
  }),
  z.array(perpAssetCtxSchema),
]);

/** Validated perpetual asset context type. */
export type ValidatedPerpAssetCtx = z.infer<typeof perpAssetCtxSchema>;

/** Validated perpetual universe metadata entry type. */
export type ValidatedPerpUniverseEntry = z.infer<typeof perpUniverseEntrySchema>;

/** Zod schema for a single L2 orderbook level. */
export const l2BookLevelSchema = z.object({
  px: z.string(),
  sz: z.string(),
  n: z.number().int().nonnegative(),
});

/** Zod schema for L2 orderbook snapshot/WS frame (`[bids, asks]`). */
export const l2BookSchema = z.object({
  coin: z.string(),
  time: z.number(),
  levels: z.tuple([z.array(l2BookLevelSchema), z.array(l2BookLevelSchema)]),
});

/** Validated L2 orderbook frame type. */
export type ValidatedL2Book = z.infer<typeof l2BookSchema>;

/** Zod schema for a single OHLCV candle (REST `candleSnapshot` and WS `candle`). */
export const candleSchema = z.object({
  t: z.number(),
  T: z.number(),
  s: z.string(),
  i: z.string(),
  o: z.string(),
  c: z.string(),
  h: z.string(),
  l: z.string(),
  v: z.string(),
  n: z.number(),
});

/** Zod schema for an array of candles from `info.candleSnapshot`. */
export const candleSnapshotSchema = z.array(candleSchema);

/** Validated OHLCV candle type. */
export type ValidatedCandle = z.infer<typeof candleSchema>;

/** Zod schema for `activeAssetCtx` WS event. */
export const activeAssetCtxEventSchema = z.object({
  coin: z.string(),
  ctx: perpAssetCtxSchema,
});

/** Zod schema for a single open perpetual position inside `clearinghouseState`. */
export const positionSchema = z.object({
  coin: z.string(),
  szi: z.string(),
  leverage: z.union([
    z.object({
      type: z.literal("cross"),
      value: z.number(),
    }),
    z.object({
      type: z.literal("isolated"),
      value: z.number(),
      rawUsd: z.string(),
    }),
  ]),
  entryPx: z.string(),
  positionValue: z.string(),
  unrealizedPnl: z.string(),
  returnOnEquity: z.string(),
  liquidationPx: z.string().nullable(),
  marginUsed: z.string(),
  maxLeverage: z.number(),
});

/** Validated perpetual position type. */
export type ValidatedPosition = z.infer<typeof positionSchema>;

/** Zod schema for `info.clearinghouseState` and WS `clearinghouseState` payloads. */
export const clearinghouseStateSchema = z.object({
  marginSummary: z.object({
    accountValue: z.string(),
    totalNtlPos: z.string(),
    totalRawUsd: z.string(),
    totalMarginUsed: z.string(),
  }),
  crossMarginSummary: z.object({
    accountValue: z.string(),
    totalNtlPos: z.string(),
    totalRawUsd: z.string(),
    totalMarginUsed: z.string(),
  }),
  crossMaintenanceMarginUsed: z.string(),
  withdrawable: z.string(),
  assetPositions: z.array(
    z.object({
      type: z.string(),
      position: positionSchema,
    }),
  ),
  time: z.number().optional(),
});

/** Validated clearinghouse state type. */
export type ValidatedClearinghouseState = z.infer<typeof clearinghouseStateSchema>;

/** Zod schema for `info.frontendOpenOrders` and WS `openOrders` items (includes trigger/TP/SL). */
export const frontendOpenOrderSchema = z.object({
  coin: z.string(),
  side: z.enum(["B", "A"]),
  limitPx: z.string(),
  sz: z.string(),
  oid: z.number(),
  timestamp: z.number(),
  origSz: z.string(),
  triggerCondition: z.string(),
  isTrigger: z.boolean(),
  triggerPx: z.string(),
  isPositionTpsl: z.boolean(),
  reduceOnly: z.boolean(),
  orderType: z.string(),
  tif: z.string().nullable(),
});

/** Zod schema for array of frontend open orders. */
export const frontendOpenOrdersSchema = z.array(frontendOpenOrderSchema);

/** Validated frontend open order type. */
export type ValidatedFrontendOpenOrder = z.infer<typeof frontendOpenOrderSchema>;

/** Zod schema for a single user fill entry. */
export const userFillSchema = z.object({
  coin: z.string(),
  px: z.string(),
  sz: z.string(),
  side: z.enum(["B", "A"]),
  time: z.number(),
  startPosition: z.string(),
  dir: z.string(),
  closedPnl: z.string(),
  hash: z.string(),
  oid: z.number(),
  crossed: z.boolean(),
  fee: z.string(),
  builderFee: z.string().optional(),
  tid: z.number(),
  feeToken: z.string(),
});

/** Zod schema for user fills array. */
export const userFillsSchema = z.array(userFillSchema);

/** Validated user fill type. */
export type ValidatedUserFill = z.infer<typeof userFillSchema>;

/** Zod schema for `info.maxBuilderFee` response (integer tenths of a bps). */
export const maxBuilderFeeSchema = z.number().nonnegative();

const bulkStatusesContainerSchema = z.object({
  response: z.object({
    data: z.object({
      statuses: z.array(z.unknown()),
    }),
  }),
});

/**
 * Safely extracts `response.data.statuses` from either a resolved `OrderSuccessResponse`
 * or an `ApiRequestError`'s `.response` object using Zod boundary validation.
 */
export function extractOrderStatuses(raw: unknown): unknown[] | null {
  const direct = bulkStatusesContainerSchema.safeParse(raw);
  if (direct.success) {
    return direct.data.response.data.statuses;
  }
  if (typeof raw === "object" && raw !== null && "response" in raw) {
    const nested = bulkStatusesContainerSchema.safeParse((raw as { response: unknown }).response);
    if (nested.success) {
      return nested.data.response.data.statuses;
    }
  }
  return null;
}
