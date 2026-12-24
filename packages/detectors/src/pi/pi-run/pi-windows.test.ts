import { describe, expect, it } from "vitest";

import { estimateTokens } from "../pi-batch/pi-batch-pack.js";
import { splitIntoWindows } from "./pi-windows.js";

/** Deterministic filler: `lines` lines of `width` visible characters. */
const fileOf = (lines: number, width: number): string =>
  Array.from({ length: lines }, (_, index) =>
    `line ${String(index + 1).padStart(5, "0")} `.padEnd(width, "x"),
  ).join("\n");

/** Synthetic numeric export: `lines` rows of semicolon-separated numbers. */
const csvOf = (lines: number): string =>
  Array.from({ length: lines }, (_, index) =>
    [
      String(index + 1).padStart(6, "0"),
      String(index * 7919).padStart(9, "0"),
      "20261012",
      String(index * 31).padStart(7, "0"),
    ].join(";"),
  ).join("\n");

const singleWindowTest = (): void => {
  it("keeps a file within the target as one window starting at line 1", () => {
    const text = fileOf(20, 40);
    expect(estimateTokens(text)).toBeLessThanOrEqual(1000);
    expect(splitIntoWindows(text, 1000)).toEqual([{ startLine: 1, text }]);
  });
};

const coverageTest = (): void => {
  it("covers every line exactly once, in order, with absolute start lines", () => {
    const text = fileOf(300, 60);
    const target = Math.ceil(estimateTokens(text) / 3);
    const windows = splitIntoWindows(text, target);
    expect(windows.length).toBeGreaterThanOrEqual(3);
    expect(windows[0]?.startLine).toBe(1);
    const lines = text.split("\n");
    const nextLine = windows.reduce((next, window) => {
      expect(window.startLine).toBe(next);
      const count = window.text.split("\n").length;
      expect(window.text).toBe(lines.slice(next - 1, next - 1 + count).join("\n"));
      return next + count;
    }, 1);
    expect(nextLine - 1).toBe(lines.length);
    expect(windows.map((window) => window.text).join("\n")).toBe(text);
  });
};

const targetLimitTest = (): void => {
  it("never exceeds the target unless a single line does", () => {
    const text = fileOf(300, 60);
    const target = Math.ceil(estimateTokens(text) / 3);
    splitIntoWindows(text, target).forEach((window) => {
      expect(estimateTokens(window.text)).toBeLessThanOrEqual(target);
    });
    const giant = ["short", "y".repeat(10_000), "short"].join("\n");
    const windows = splitIntoWindows(giant, 100);
    expect(windows.map((window) => window.text)).toEqual(["short", "y".repeat(10_000), "short"]);
    expect(windows.map((window) => window.startLine)).toEqual([1, 2, 3]);
  });
};

const numericExportTest = (): void => {
  it("splits a numeric export that a digit-blind estimate would fit in one window", () => {
    const text = csvOf(400);
    const digitBlind = Math.round(text.length / 3.5 + text.split("\n").length * 1.5);
    const target = digitBlind + 100;
    const windows = splitIntoWindows(text, target);
    expect(windows.length).toBeGreaterThan(1);
    windows.forEach((window) => {
      expect(estimateTokens(window.text)).toBeLessThanOrEqual(target);
    });
    expect(windows.map((window) => window.text).join("\n")).toBe(text);
  });
};

const deterministicTest = (): void => {
  it("is deterministic and keeps a trailing newline as the last numbered line", () => {
    const text = `${fileOf(120, 50)}\n`;
    const first = splitIntoWindows(text, 500);
    expect(splitIntoWindows(text, 500)).toEqual(first);
    expect(first.map((window) => window.text).join("\n")).toBe(text);
    expect(first.at(-1)?.text.endsWith("\n")).toBe(true);
  });
};

describe("splitIntoWindows", () => {
  singleWindowTest();
  coverageTest();
  targetLimitTest();
  numericExportTest();
  deterministicTest();
});
