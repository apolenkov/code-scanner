import { describe, expect, it } from "vitest";

import { countPlannedByFolder, folderPercent } from "./folder-progress.js";

const testCase1 = (): void => {
  const counts = countPlannedByFolder(["apps/cli/a.ts", "apps/cli/b.ts", "docs/c.md"]);
  expect(counts.get("apps/cli")).toBe(2);
  expect(counts.get("apps")).toBe(2);
  expect(counts.get("docs")).toBe(1);
  expect(counts.get("")).toBe(3);
};

const testCase2 = (): void => {
  expect(folderPercent(63, 100)).toBe(63);
  expect(folderPercent(999, 1000)).toBe(99);
};

const testCase3 = (): void => {
  expect(folderPercent(5, null)).toBeNull();
  expect(folderPercent(5, 0)).toBeNull();
};

describe("countPlannedByFolder", () => {
  it("counts planned files under every ancestor folder", testCase1);
});

describe("folderPercent", () => {
  it("divides verdict files by planned files", testCase2);

  it("stays null without a usable plan", testCase3);
});

it("counts byte names under their displayed folder", () => {
  const counts = countPlannedByFolder([".git/[bytes:7372632f636166e92e7473]", "src/a.ts"]);
  expect(counts.get("src")).toBe(2);
  expect(counts.has(".git")).toBe(false);
});

it("counts literal and undecodable folders independently", () => {
  const counts = countPlannedByFolder([
    "src/caf\\xE9/b.ts",
    ".git/[bytes:7372632f636166e92f612e7473]",
  ]);
  expect(counts.get("src")).toBe(2);
  expect(counts.get("src/caf\\xE9")).toBe(1);
  expect(counts.get(".git/[bytes:7372632f636166e9]")).toBe(1);
});
