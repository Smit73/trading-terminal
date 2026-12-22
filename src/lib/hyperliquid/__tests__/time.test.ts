import { TickMarkType, type UTCTimestamp } from "lightweight-charts";
import { describe, expect, it } from "vitest";
import {
  extractChartTimeDate,
  formatLocalChartTooltipTime,
  formatLocalDateTimeFull,
  formatLocalFillTime,
  formatLocalTickMark,
  getLocalTimeZoneLabel,
} from "../time";

describe("local timezone chart & fill formatters", () => {
  // 2025-01-01T02:30:45Z — crosses year/month/day boundary in America/Los_Angeles (UTC-8 -> 2024-12-31 18:30:45)
  const winterBoundarySec = 1_735_698_645 as UTCTimestamp;
  // 2025-07-15T00:00:05Z — summer DST in America/Los_Angeles (UTC-7 -> 2025-07-14 17:00:05) and midnight in UTC
  const summerMidnightUtcSec = 1_752_537_605 as UTCTimestamp;

  it("extracts exact UTC instants from UTCTimestamp, BusinessDay, and YYYY-MM-DD without shifting epoch values", () => {
    expect(extractChartTimeDate(winterBoundarySec)?.toISOString()).toBe("2025-01-01T02:30:45.000Z");
    expect(extractChartTimeDate({ year: 2026, month: 3, day: 15 })?.toISOString()).toBe(
      "2026-03-15T00:00:00.000Z",
    );
    expect(extractChartTimeDate("2026-03-15")?.toISOString()).toBe("2026-03-15T00:00:00.000Z");
    expect(extractChartTimeDate(Number.NaN as UTCTimestamp)).toBeNull();
    expect(extractChartTimeDate("invalid-date")).toBeNull();
  });

  it("formats crosshair tooltips accurately into target local timezones including DST and midnight 00:00", () => {
    const utcTooltip = formatLocalChartTooltipTime(summerMidnightUtcSec, {
      locale: "en-US",
      timeZone: "UTC",
    });
    expect(utcTooltip).toContain("Jul 15, 2025");
    expect(utcTooltip).toContain("00:00");
    expect(utcTooltip).not.toContain("24:00");

    const laSummerTooltip = formatLocalChartTooltipTime(summerMidnightUtcSec, {
      locale: "en-US",
      timeZone: "America/Los_Angeles",
    });
    expect(laSummerTooltip).toContain("Jul 14, 2025");
    expect(laSummerTooltip).toContain("17:00");

    const laWinterTooltip = formatLocalChartTooltipTime(winterBoundarySec, {
      locale: "en-US",
      timeZone: "America/Los_Angeles",
    });
    expect(laWinterTooltip).toContain("Dec 31, 2024");
    expect(laWinterTooltip).toContain("18:30");

    const tokyoWinterTooltip = formatLocalChartTooltipTime(winterBoundarySec, {
      locale: "en-US",
      timeZone: "Asia/Tokyo",
    });
    expect(tokyoWinterTooltip).toContain("Jan 01, 2025");
    expect(tokyoWinterTooltip).toContain("11:30");
  });

  it("formats all five Lightweight Charts TickMarkType values in the local timezone", () => {
    // UTC assertions
    expect(formatLocalTickMark(winterBoundarySec, TickMarkType.Year, "en-US", "UTC")).toBe("2025");
    expect(formatLocalTickMark(winterBoundarySec, TickMarkType.Month, "en-US", "UTC")).toBe("Jan");
    expect(formatLocalTickMark(winterBoundarySec, TickMarkType.DayOfMonth, "en-US", "UTC")).toBe(
      "Jan 1",
    );
    expect(formatLocalTickMark(winterBoundarySec, TickMarkType.Time, "en-US", "UTC")).toBe("02:30");
    expect(
      formatLocalTickMark(winterBoundarySec, TickMarkType.TimeWithSeconds, "en-US", "UTC"),
    ).toBe("02:30:45");

    // America/Los_Angeles (PST = UTC-8) crosses back into Dec 31, 2024
    expect(
      formatLocalTickMark(winterBoundarySec, TickMarkType.Year, "en-US", "America/Los_Angeles"),
    ).toBe("2024");
    expect(
      formatLocalTickMark(winterBoundarySec, TickMarkType.Month, "en-US", "America/Los_Angeles"),
    ).toBe("Dec");
    expect(
      formatLocalTickMark(
        winterBoundarySec,
        TickMarkType.DayOfMonth,
        "en-US",
        "America/Los_Angeles",
      ),
    ).toBe("Dec 31");
    expect(
      formatLocalTickMark(winterBoundarySec, TickMarkType.Time, "en-US", "America/Los_Angeles"),
    ).toBe("18:30");
    expect(
      formatLocalTickMark(
        winterBoundarySec,
        TickMarkType.TimeWithSeconds,
        "en-US",
        "America/Los_Angeles",
      ),
    ).toBe("18:30:45");

    // Midnight renders 00:00 (h23), never 24:00
    expect(formatLocalTickMark(summerMidnightUtcSec, TickMarkType.Time, "en-US", "UTC")).toBe(
      "00:00",
    );
    expect(formatLocalTickMark(Number.NaN as UTCTimestamp, TickMarkType.Time, "en-US")).toBeNull();
  });

  it("returns concise local timezone labels and formats Recent Fills timestamps cleanly", () => {
    expect(
      getLocalTimeZoneLabel(new Date("2025-01-15T12:00:00Z"), {
        locale: "en-US",
        timeZone: "America/Los_Angeles",
      }),
    ).toBe("PST");
    expect(
      getLocalTimeZoneLabel(new Date("2025-07-15T12:00:00Z"), {
        locale: "en-US",
        timeZone: "America/Los_Angeles",
      }),
    ).toBe("PDT");
    expect(
      getLocalTimeZoneLabel(new Date("2025-01-15T12:00:00Z"), {
        locale: "en-US",
        timeZone: "UTC",
      }),
    ).toBe("UTC");

    expect(
      formatLocalFillTime(Number(summerMidnightUtcSec) * 1000, {
        locale: "en-US",
        timeZone: "UTC",
      }),
    ).toBe("00:00:05");
    expect(
      formatLocalFillTime(Number(summerMidnightUtcSec) * 1000, {
        locale: "en-US",
        timeZone: "America/Los_Angeles",
      }),
    ).toBe("17:00:05");
    expect(formatLocalFillTime(Number.NaN)).toBe("—");

    const full = formatLocalDateTimeFull(Number(winterBoundarySec) * 1000, {
      locale: "en-US",
      timeZone: "America/Los_Angeles",
    });
    expect(full).toContain("Dec 31, 2024");
    expect(full).toContain("18:30:45");
    expect(full).toContain("PST");
    expect(formatLocalDateTimeFull(Number.POSITIVE_INFINITY)).toBe("");
  });
});
