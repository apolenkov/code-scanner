import { describe, expect, it } from "vitest";

import type { ContextResponse } from "../api/types.js";
import { extractFoundValue, findMaskWindow } from "./context-window.js";

const responseOf = (
  lines: readonly string[],
  hitLine = 12,
): ContextResponse => ({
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
  it("finds a unique masked window by code points", () => {
    const line = "Contact: Баранов А. В. (platform)";
    const window = findMaskWindow("Ба…В. [13]", line);
    if (window === null) {
      throw new Error("expected a mask window");
    }
    const chars = Array.from(line);
    expect(chars.slice(window.start, window.end).join("")).toBe(
      "Баранов А. В.",
    );
  });

  it("returns null when the window matches twice", () => {
    expect(findMaskWindow("ab…yz [5]", "abWyz abQyz")).toBeNull();
  });

  it("returns null for a fully hidden short value", () => {
    expect(findMaskWindow("…", "anything")).toBeNull();
  });

  it("returns null when the mask has no length suffix", () => {
    expect(findMaskWindow("ab…yz", "abocy")).toBeNull();
  });

  it("counts emoji as one code point on both sides", () => {
    const line = "x 🅰️🅱️ y";
    expect(findMaskWindow("🅰️…🅱️ [4]", line)).not.toBeNull();
  });

  it("returns null when the value is absent from the line", () => {
    expect(findMaskWindow("Ба…В. [13]", "Contact: nobody here")).toBeNull();
  });
});

describe("extractFoundValue", () => {
  it("returns the unique window text from the hit line", () => {
    const response = responseOf(
      ["before", "Contact: Баранов А. В. (x)", "after"],
      12,
    );
    expect(
      extractFoundValue("Ба…В. [13]", response, { startLine: 12, endLine: 12 }),
    ).toBe("Баранов А. В.");
  });

  it("returns null when the window matches twice in one line", () => {
    const response = responseOf(["ab123456yz ab876543yz"]);
    expect(
      extractFoundValue("ab…yz [10]", response, { startLine: 12, endLine: 12 }),
    ).toBeNull();
  });

  it("returns null when three candidates spread across two lines", () => {
    const response = responseOf(["ab123456yz", "ab876543yz abABCDEFyz"]);
    expect(
      extractFoundValue("ab…yz [10]", response, {
        startLine: 11,
        endLine: 12,
      }),
    ).toBeNull();
  });

  it("returns null when two span lines each match once", () => {
    const response: ContextResponse = {
      hit: { start: 12, end: 13 },
      hitLine: 12,
      fileSha: "a".repeat(64),
      lines: [
        { n: 12, text: "Contact: Баранов А. В. (x)", truncated: false },
        { n: 13, text: "Copy: Баранов А. В. (y)", truncated: false },
      ],
    };
    expect(
      extractFoundValue("Ба…В. [13]", response, { startLine: 12, endLine: 13 }),
    ).toBeNull();
  });

  it("does not join lines for a multiline span", () => {
    const response: ContextResponse = {
      hit: { start: 12, end: 13 },
      hitLine: 12,
      fileSha: "a".repeat(64),
      lines: [
        { n: 12, text: "prefix Ба", truncated: false },
        { n: 13, text: "ранов А. В. suffix", truncated: false },
      ],
    };
    expect(
      extractFoundValue("Ба…В. [13]", response, { startLine: 12, endLine: 13 }),
    ).toBeNull();
  });

  it("returns null without a span or without the hit line", () => {
    const response = responseOf(["Contact: Баранов А. В. (x)"]);
    expect(extractFoundValue("Ба…В. [13]", response, undefined)).toBeNull();
    expect(
      extractFoundValue("Ба…В. [13]", responseOf(["other"]), {
        startLine: 12,
        endLine: 12,
      }),
    ).toBeNull();
  });

  it("keeps short values hidden", () => {
    const response = responseOf(["abWyz"]);
    expect(
      extractFoundValue("ab…yz [5]", response, { startLine: 12, endLine: 12 }),
    ).toBeNull();
  });
});

describe("narrower masks (mask edge setting)", () => {
  it("anchors a one-point mask on its single edge characters", () => {
    const line = "token = abcdefghijkl;";
    const window = findMaskWindow("a…l [12]", line);
    if (window === null) {
      throw new Error("expected a mask window");
    }
    expect(Array.from(line).slice(window.start, window.end).join("")).toBe(
      "abcdefghijkl",
    );
  });

  it("finds one-point windows by code points around an emoji edge", () => {
    const line = "x 😀bcdefghi😎 y";
    const window = findMaskWindow("😀…😎 [10]", line);
    if (window === null) {
      throw new Error("expected a mask window");
    }
    expect(Array.from(line).slice(window.start, window.end).join("")).toBe(
      "😀bcdefghi😎",
    );
  });

  it("is ambiguous, so unhighlighted, when a one-point mask matches twice", () => {
    expect(findMaskWindow("a…z [5]", "abcdz abXYz")).toBeNull();
  });

  it("never anchors on an edge-less mask, even when one window fits", () => {
    // '… [12]' says nothing about the value: with empty edges every window
    // of the line would match, a 12-character line included.
    expect(findMaskWindow("… [12]", "abcdefghijkl")).toBeNull();
    expect(findMaskWindow("… [12]", "abcdefghijklmnop")).toBeNull();
    const response = responseOf(["abcdefghijkl"]);
    expect(
      extractFoundValue("… [12]", response, { startLine: 12, endLine: 12 }),
    ).toBeNull();
  });

  it("rejects masks whose edges are unbalanced or wider than two points", () => {
    expect(findMaskWindow("abc…xyz [9]", "abcdefxyz")).toBeNull();
    expect(findMaskWindow("ab…z [9]", "abcdefghz")).toBeNull();
    expect(findMaskWindow("a…yz [9]", "abcdefgyz")).toBeNull();
    expect(findMaskWindow("ab…yz… [9]", "abcdefghi")).toBeNull();
  });

  it("extracts the found value from a one-point mask", () => {
    const response = responseOf(["before", "key = abcdefghijkl ;", "after"]);
    expect(
      extractFoundValue("a…l [12]", response, { startLine: 12, endLine: 12 }),
    ).toBe("abcdefghijkl");
  });
});
