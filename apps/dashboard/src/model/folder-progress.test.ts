import { describe, expect, it } from "vitest";

import { countPlannedByFolder, folderPercent } from "./folder-progress.js";

describe("countPlannedByFolder", () => {
  it("counts planned files under every ancestor folder", () => {
    const counts = countPlannedByFolder([
      "apps/cli/a.ts",
      "apps/cli/b.ts",
      "docs/c.md",
    ]);
    expect(counts.get("apps/cli")).toBe(2);
    expect(counts.get("apps")).toBe(2);
    expect(counts.get("docs")).toBe(1);
    expect(counts.get("")).toBe(3);
  });
});

describe("folderPercent", () => {
  it("divides verdict files by planned files", () => {
    expect(folderPercent(63, 100)).toBe(63);
  });

  it("stays null without a usable plan", () => {
    expect(folderPercent(5, null)).toBeNull();
    expect(folderPercent(5, 0)).toBeNull();
  });
});
