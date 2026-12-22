import { TickMarkType, type Time } from "lightweight-charts";

/** Optional locale and IANA timezone overrides (defaults to browser-local settings). */
export interface LocalTimeFormatOptions {
  /** BCP 47 locale tag (defaults to browser locale when omitted). */
  locale?: string;
  /** IANA timezone identifier (defaults to browser local timezone when omitted). */
  timeZone?: string;
}

const MAX_CACHED_FORMATTERS = 64;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function normalizeLocale(locale?: string): string | undefined {
  if (!locale) return undefined;
  const trimmed = locale.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function getCachedFormatter(
  cacheKey: string,
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const cached = formatterCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  if (formatterCache.size >= MAX_CACHED_FORMATTERS) {
    const oldestKey = formatterCache.keys().next().value;
    if (oldestKey !== undefined) {
      formatterCache.delete(oldestKey);
    }
  }
  formatterCache.set(cacheKey, formatter);
  return formatter;
}

/**
 * Converts a Lightweight Charts {@link Time} value (`UTCTimestamp` in UTC seconds, `BusinessDay`,
 * or `YYYY-MM-DD` string) into a JavaScript `Date` representing the exact UTC instant without
 * shifting raw epoch timestamps.
 */
export function extractChartTimeDate(time: Time): Date | null {
  if (typeof time === "number") {
    if (!Number.isFinite(time)) return null;
    const date = new Date(time * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof time === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(time);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (
    typeof time === "object" &&
    time !== null &&
    typeof time.year === "number" &&
    typeof time.month === "number" &&
    typeof time.day === "number"
  ) {
    const date = new Date(Date.UTC(time.year, time.month - 1, time.day));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
}

/**
 * Formats a Lightweight Charts {@link Time} value for the crosshair tooltip and OHLC hover readout
 * in the user's local timezone (`Intl.DateTimeFormat` with `hourCycle: "h23"` so midnight renders
 * as `00:00` instead of `24:00`). Raw UTC epoch timestamps are never mutated.
 */
export function formatLocalChartTooltipTime(time: Time, options?: LocalTimeFormatOptions): string {
  const date = extractChartTimeDate(time);
  if (!date) return "";

  const locale = normalizeLocale(options?.locale);
  const timeZone = options?.timeZone;
  const cacheKey = `tooltip|${locale ?? ""}|${timeZone ?? ""}`;

  const formatter = getCachedFormatter(cacheKey, locale, {
    timeZone,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  return formatter.format(date);
}

/**
 * Lightweight Charts v5 `timeScale.tickMarkFormatter` implementation rendering every
 * {@link TickMarkType} (`Year`, `Month`, `DayOfMonth`, `Time`, `TimeWithSeconds`) as a compact
 * local-timezone X-axis label directly from raw UTC epoch timestamps.
 *
 * Returns `null` only if `time` is invalid so Lightweight Charts can safely fall back.
 */
export function formatLocalTickMark(
  time: Time,
  tickMarkType: TickMarkType,
  locale?: string,
  timeZone?: string,
): string | null {
  const date = extractChartTimeDate(time);
  if (!date) return null;

  const resolvedLocale = normalizeLocale(locale);
  const cacheKey = `tick|${String(tickMarkType)}|${resolvedLocale ?? ""}|${timeZone ?? ""}`;

  let formatOptions: Intl.DateTimeFormatOptions;
  switch (tickMarkType) {
    case TickMarkType.Year:
      formatOptions = { timeZone, year: "numeric" };
      break;
    case TickMarkType.Month:
      formatOptions = { timeZone, month: "short" };
      break;
    case TickMarkType.DayOfMonth:
      formatOptions = { timeZone, month: "short", day: "numeric" };
      break;
    case TickMarkType.Time:
      formatOptions = { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
      break;
    case TickMarkType.TimeWithSeconds:
      formatOptions = {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      };
      break;
    default:
      formatOptions = { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
      break;
  }

  return getCachedFormatter(cacheKey, resolvedLocale, formatOptions).format(date);
}

/**
 * Returns a concise short timezone label (e.g. `PST`, `EDT`, `UTC`, `GMT-7`) for the user's
 * browser timezone. Resolve inside a client `useEffect` when rendering in React to avoid SSR
 * hydration mismatches between server and browser timezones.
 */
export function getLocalTimeZoneLabel(
  date: Date = new Date(),
  options?: LocalTimeFormatOptions,
): string {
  const locale = normalizeLocale(options?.locale);
  const timeZone = options?.timeZone;
  const cacheKey = `tzlabel|${locale ?? ""}|${timeZone ?? ""}`;

  try {
    const parts = getCachedFormatter(cacheKey, locale, {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(date);
    const tzPart = parts.find((part) => part.type === "timeZoneName")?.value.trim();
    if (tzPart) {
      return tzPart;
    }
  } catch {
    // Fall through to deterministic UTC offset label if Intl short name is unavailable.
  }

  const offsetMin = -date.getTimezoneOffset();
  if (offsetMin === 0) return "UTC";
  const sign = offsetMin > 0 ? "+" : "-";
  const absMin = Math.abs(offsetMin);
  const hours = Math.floor(absMin / 60);
  const mins = absMin % 60;
  return mins === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${String(mins).padStart(2, "0")}`;
}

/**
 * Formats a millisecond epoch fill timestamp into compact browser-local `HH:MM:SS` time for the
 * Account Drawer Recent Fills table. Returns `"—"` for non-finite timestamps.
 */
export function formatLocalFillTime(epochMs: number, options?: LocalTimeFormatOptions): string {
  if (!Number.isFinite(epochMs)) return "—";
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return "—";

  const locale = normalizeLocale(options?.locale);
  const timeZone = options?.timeZone;
  const cacheKey = `fill|${locale ?? ""}|${timeZone ?? ""}`;

  return getCachedFormatter(cacheKey, locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/**
 * Formats a millisecond epoch timestamp into a full browser-local date, time, and timezone string
 * suitable for hover `title` tooltips (e.g., `"Dec 22, 2026, 14:30:05 MST"`).
 */
export function formatLocalDateTimeFull(epochMs: number, options?: LocalTimeFormatOptions): string {
  if (!Number.isFinite(epochMs)) return "";
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return "";

  const locale = normalizeLocale(options?.locale);
  const timeZone = options?.timeZone;
  const cacheKey = `full|${locale ?? ""}|${timeZone ?? ""}`;

  return getCachedFormatter(cacheKey, locale, {
    timeZone,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(date);
}
