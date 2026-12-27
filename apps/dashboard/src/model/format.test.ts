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

const testCase1 = (): void => {
  expect(formatClock(AT)).toBe(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(AT)),
  );
  expect(formatClock(AT)).toMatch(/^\d{2}:\d{2}$/);
};

const testCase2 = (): void => {
  expect(formatDayTime(AT)).toBe(
    new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(AT)),
  );
  expect(formatDayTime(AT)).toContain("Sept");
};

const testCase3 = (): void => {
  expect(formatPercent(1284, 3120)).toBe("41%");
  expect(formatPercent(0, 0)).toBe("—");
};

const testCase4 = (): void => {
  expect(formatCount(1284)).toBe(new Intl.NumberFormat("en-GB").format(1284));
};

const testCase5 = (): void => {
  expect(pluralize(1, "finding")).toBe("1 finding");
  expect(pluralize(4, "finding")).toBe("4 findings");
};

const testCase6 = (): void => {
  expect(formatEta(30_000)).toBe("ETA < 1 min");
};

const testCase7 = (): void => {
  expect(formatEta(12 * 60_000)).toBe("ETA ~12 min");
};

const testCase8 = (): void => {
  expect(formatEta(65 * 60_000)).toBe("ETA ~1 h 5 min");
};

const testCase9 = (): void => {
  // NaN never compares <= 0, so a guard on the sign alone would print
  // "NaN%".
  expect(formatPercent(1, Number.NaN)).toBe("—");
  expect(formatPercent(1, Number.POSITIVE_INFINITY)).toBe("—");
};

const testCase10 = (): void => {
  expect(formatClockSec(AT)).toBe(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(AT)),
  );
  expect(formatClockSec(AT)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
};

const testCase11 = (): void => {
  expect(formatShortCommit("2c78a69f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6")).toBe("2c78a69");
  expect(formatShortCommit("a91c3f")).toBe("a91c3f");
  expect(formatShortCommit(undefined)).toBeNull();
};

const AT = Date.parse("2026-09-22T23:04:00.000Z");

describe("formatClock / formatDayTime", () => {
  it("formats HH:MM on the 24-hour en-GB clock", testCase1);

  it("formats day + clock in English regardless of browser locale", testCase2);
});

describe("formatPercent", () => {
  it("renders a rounded percent", testCase3);
});

describe("formatCount", () => {
  it("groups thousands in en-GB", testCase4);
});

describe("pluralize", () => {
  it("pluralizes with s", testCase5);
});

describe("formatEta", () => {
  it("marks sub-minute remains", testCase6);

  it("rounds minutes", testCase7);

  it("splits hours and minutes", testCase8);

  it("carries rounded minutes into the next hour", () => {
    expect(formatEta(59.8 * 60_000)).toBe("ETA ~1 h");
    expect(formatEta(119.8 * 60_000)).toBe("ETA ~2 h");
    expect(formatEta(119.4 * 60_000)).toBe("ETA ~1 h 59 min");
  });
});

describe("formatPercent non-finite totals", () => {
  it("prints a dash instead of NaN%", testCase9);
});

describe("formatClockSec / formatShortCommit", () => {
  it("formats HH:MM:SS on the 24-hour en-GB clock", testCase10);

  it("shortens a commit to 7 chars", testCase11);
});
