import { describe, expect, it } from "vitest";

import type { ContextResponse } from "../../api/types.js";
import { extractFoundValue, findMaskWindow } from "./context-window.js";

const testCase1 = (): void => {
  const line = "Contact: Баранов А. В. (platform)";
  const window = findMaskWindow("Ба…В. [13]", line);
  if (window === null) {
    throw new Error("expected a mask window");
  }
  const chars = Array.from(line);
  expect(chars.slice(window.start, window.end).join("")).toBe("Баранов А. В.");
};

const testCase2 = (): void => {
  expect(findMaskWindow("ab…yz [5]", "abWyz abQyz")).toBeNull();
};

const testCase3 = (): void => {
  expect(findMaskWindow("…", "anything")).toBeNull();
};

const testCase4 = (): void => {
  expect(findMaskWindow("ab…yz", "abocy")).toBeNull();
};

const testCase5 = (): void => {
  const line = "x 🅰️🅱️ y";
  expect(findMaskWindow("🅰️…🅱️ [4]", line)).not.toBeNull();
};

const testCase6 = (): void => {
  expect(findMaskWindow("Ба…В. [13]", "Contact: nobody here")).toBeNull();
};

const testCase7 = (): void => {
  const response = responseOf(["before", "Contact: Баранов А. В. (x)", "after"], 12);
  expect(extractFoundValue("Ба…В. [13]", response, { startLine: 12, endLine: 12 })).toBe(
    "Баранов А. В.",
  );
};

const testCase8 = (): void => {
  const response = responseOf(["ab123456yz ab876543yz"]);
  expect(extractFoundValue("ab…yz [10]", response, { startLine: 12, endLine: 12 })).toBeNull();
};

const testCase9 = (): void => {
  const response = responseOf(["ab123456yz", "ab876543yz abABCDEFyz"]);
  expect(
    extractFoundValue("ab…yz [10]", response, {
      startLine: 11,
      endLine: 12,
    }),
  ).toBeNull();
};

const testCase10 = (): void => {
  const response: ContextResponse = {
    hit: { start: 12, end: 13 },
    hitLine: 12,
    fileSha: "a".repeat(64),
    lines: [
      { n: 12, text: "Contact: Баранов А. В. (x)", truncated: false },
      { n: 13, text: "Copy: Баранов А. В. (y)", truncated: false },
    ],
  };
  expect(extractFoundValue("Ба…В. [13]", response, { startLine: 12, endLine: 13 })).toBeNull();
};

const testCase11 = (): void => {
  const response: ContextResponse = {
    hit: { start: 12, end: 13 },
    hitLine: 12,
    fileSha: "a".repeat(64),
    lines: [
      { n: 12, text: "prefix Ба", truncated: false },
      { n: 13, text: "ранов А. В. suffix", truncated: false },
    ],
  };
  expect(extractFoundValue("Ба…В. [13]", response, { startLine: 12, endLine: 13 })).toBeNull();
};

const testCase12 = (): void => {
  const response = responseOf(["Contact: Баранов А. В. (x)"]);
  expect(extractFoundValue("Ба…В. [13]", response, undefined)).toBeNull();
  expect(
    extractFoundValue("Ба…В. [13]", responseOf(["other"]), {
      startLine: 12,
      endLine: 12,
    }),
  ).toBeNull();
};

const testCase13 = (): void => {
  const response = responseOf(["abWyz"]);
  expect(extractFoundValue("ab…yz [5]", response, { startLine: 12, endLine: 12 })).toBeNull();
};

const testCase14 = (): void => {
  const line = "token = abcdefghijkl;";
  const window = findMaskWindow("a…l [12]", line);
  if (window === null) {
    throw new Error("expected a mask window");
  }
  expect(Array.from(line).slice(window.start, window.end).join("")).toBe("abcdefghijkl");
};

const testCase15 = (): void => {
  const line = "x 😀bcdefghi😎 y";
  const window = findMaskWindow("😀…😎 [10]", line);
  if (window === null) {
    throw new Error("expected a mask window");
  }
  expect(Array.from(line).slice(window.start, window.end).join("")).toBe("😀bcdefghi😎");
};

const testCase16 = (): void => {
  expect(findMaskWindow("a…z [5]", "abcdz abXYz")).toBeNull();
};

const testCase17 = (): void => {
  // '… [12]' says nothing about the value: with empty edges every window
  // of the line would match, a 12-character line included.
  expect(findMaskWindow("… [12]", "abcdefghijkl")).toBeNull();
  expect(findMaskWindow("… [12]", "abcdefghijklmnop")).toBeNull();
  const response = responseOf(["abcdefghijkl"]);
  expect(extractFoundValue("… [12]", response, { startLine: 12, endLine: 12 })).toBeNull();
};

const testCase18 = (): void => {
  expect(findMaskWindow("abc…xyz [9]", "abcdefxyz")).toBeNull();
  expect(findMaskWindow("ab…z [9]", "abcdefghz")).toBeNull();
  expect(findMaskWindow("a…yz [9]", "abcdefgyz")).toBeNull();
  expect(findMaskWindow("ab…yz… [9]", "abcdefghi")).toBeNull();
};

const testCase19 = (): void => {
  const response = responseOf(["before", "key = abcdefghijkl ;", "after"]);
  expect(extractFoundValue("a…l [12]", response, { startLine: 12, endLine: 12 })).toBe(
    "abcdefghijkl",
  );
};

const responseOf = (lines: readonly string[], hitLine = 12): ContextResponse => ({
  hit: { start: hitLine, end: hitLine },
  hitLine,
  fileSha: "a".repeat(64),
  lines: lines.map((text, index) => ({
    n: hitLine - 1 + index,
    text,
    truncated: false,
  })),
});

describe("findMaskWindow", () => {
  it("finds a unique masked window by code points", testCase1);

  it("returns null when the window matches twice", testCase2);

  it("returns null for a fully hidden short value", testCase3);

  it("returns null when the mask has no length suffix", testCase4);

  it("counts emoji as one code point on both sides", testCase5);

  it("returns null when the value is absent from the line", testCase6);
});

describe("extractFoundValue", () => {
  it("returns the unique window text from the hit line", testCase7);

  it("returns null when the window matches twice in one line", testCase8);

  it("returns null when three candidates spread across two lines", testCase9);
});

describe("extractFoundValue ambiguous spans", () => {
  it("returns null when two span lines each match once", testCase10);

  it("does not join lines for a multiline span", testCase11);
});

describe("extractFoundValue guards", () => {
  it("returns null without a span or without the hit line", testCase12);

  it("keeps short values hidden", testCase13);
});

describe("narrower masks (mask edge setting)", () => {
  it("anchors a one-point mask on its single edge characters", testCase14);

  it("finds one-point windows by code points around an emoji edge", testCase15);
});

describe("narrower masks edge validity", () => {
  it("is ambiguous, so unhighlighted, when a one-point mask matches twice", testCase16);

  it("never anchors on an edge-less mask, even when one window fits", testCase17);
});

describe("narrower masks extraction", () => {
  it("rejects masks whose edges are unbalanced or wider than two points", testCase18);

  it("extracts the found value from a one-point mask", testCase19);
});
