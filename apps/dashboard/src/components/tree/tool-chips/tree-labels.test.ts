import { describe, expect, it } from "vitest";

import { buildFileTree, toTreeEntries } from "../../../model/file-adapter/file-tree.js";
import { glyphFor, splitHighlight, TREE_GLYPHS } from "./tree-labels.js";

const testCase1 = (): void => {
  expect(TREE_GLYPHS.error.glyph).toBe("!");
  expect(TREE_GLYPHS.error.label).toBe("couldn't check");
  expect(TREE_GLYPHS.high.glyph).toBe("▲");
  expect(TREE_GLYPHS.medium.glyph).toBe("◆");
  expect(TREE_GLYPHS.low.glyph).toBe("○");
  expect(TREE_GLYPHS.clean.glyph).toBe("✓");
  expect(TREE_GLYPHS.skipped.glyph).toBe("⊘");
  expect(TREE_GLYPHS.unchecked.glyph).toBe("◌");
  expect(TREE_GLYPHS.scanning.glyph).toBe("◐");
  Object.values(TREE_GLYPHS).forEach((glyph) => {
    expect(glyph.label.length).toBeGreaterThan(0);
    expect(glyph.classes.length).toBeGreaterThan(0);
  });
};

const testCase2 = (): void => {
  const root = buildFileTree(toTreeEntries([{ path: "src/a.ts", verdict: "flagged" }], []));
  const folder = root.children[0];
  if (folder === undefined) throw new Error("folder not built");
  expect(glyphFor(folder, true).glyph).toBe("◐");
  expect(glyphFor(folder, false).glyph).toBe("✓");
};

const testCase3 = (): void => {
  expect(splitHighlight("src/CliRunner.ts", "cli")).toEqual([
    { start: 0, text: "src/", hit: false },
    { start: 4, text: "Cli", hit: true },
    { start: 7, text: "Runner.ts", hit: false },
  ]);
};

const testCase4 = (): void => {
  expect(splitHighlight("a.ts", "  ")).toEqual([{ start: 0, text: "a.ts", hit: false }]);
};

describe("TREE_GLYPHS", () => {
  it("covers the status vocabulary with glyph, word and color", testCase1);

  it("prefers the scanning glyph on folders while live", testCase2);
});

describe("splitHighlight", () => {
  it("marks every case-insensitive occurrence", testCase3);

  it("returns the whole name untouched without a query", testCase4);
});
