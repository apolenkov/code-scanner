import { describe, expect, it } from "vitest";

import {
  formatClock,
  formatClockSec,
  formatCount,
  formatDayTime,
  formatEta,
  formatPercent,
  formatShortCommit,
  pluralize,
} from "./format.js";

const AT = Date.parse("2026-09-22T23:04:00.000Z");

describe("formatClock / formatDayTime", () => {
  it("formats HH:MM on the 24-hour en-GB clock", () => {
    expect(formatClock(AT)).toBe(
      new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(AT)),
    );
    expect(formatClock(AT)).toMatch(/^\d{2}:\d{2}$/);
  });

  it("formats day + clock in English regardless of browser locale", () => {
    expect(formatDayTime(AT)).toBe(
      new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(AT)),
    );
    expect(formatDayTime(AT)).toContain("Sept");
  });
});

describe("formatPercent", () => {
  it("renders a rounded percent", () => {
    expect(formatPercent(1284, 3120)).toBe("41%");
    expect(formatPercent(0, 0)).toBe("—");
  });
});

describe("formatCount", () => {
  it("groups thousands in en-GB", () => {
    expect(formatCount(1284)).toBe(new Intl.NumberFormat("en-GB").format(1284));
  });
});

describe("pluralize", () => {
  it("pluralizes with s", () => {
    expect(pluralize(1, "finding")).toBe("1 finding");
    expect(pluralize(4, "finding")).toBe("4 findings");
  });
});

describe("formatEta", () => {
  it("marks sub-minute remains", () => {
    expect(formatEta(30_000)).toBe("ETA < 1 min");
  });

  it("rounds minutes", () => {
    expect(formatEta(12 * 60_000)).toBe("ETA ~12 min");
  });

  it("splits hours and minutes", () => {
    expect(formatEta(65 * 60_000)).toBe("ETA ~1 h 5 min");
  });
});

describe("formatPercent non-finite totals", () => {
  it("prints a dash instead of NaN%", () => {
    // NaN never compares <= 0, so a guard on the sign alone would print
    // "NaN%".
    expect(formatPercent(1, Number.NaN)).toBe("—");
    expect(formatPercent(1, Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatClockSec / formatShortCommit", () => {
  it("formats HH:MM:SS on the 24-hour en-GB clock", () => {
    expect(formatClockSec(AT)).toBe(
      new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date(AT)),
    );
    expect(formatClockSec(AT)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("shortens a commit to 7 chars", () => {
    expect(formatShortCommit("2c78a69f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6")).toBe(
      "2c78a69",
    );
    expect(formatShortCommit("a91c3f")).toBe("a91c3f");
    expect(formatShortCommit(undefined)).toBeNull();
  });
});
