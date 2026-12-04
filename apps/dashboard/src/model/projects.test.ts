import { describe, expect, it } from "vitest";

import { makeScanSummary } from "../test-utils/fixtures.js";
import { deltaLabel, groupByProject } from "./projects.js";

const scan = (
  id: string,
  targetDir: string,
  startedAt: number,
  findings: number,
) =>
  makeScanSummary({
    id,
    targetDir,
    repoName: targetDir.split("/").pop() ?? id,
    startedAt,
    counts: { findings, flagged: 0, files: 10 },
  });

describe("groupByProject", () => {
  it("groups scans by target dir with the newest first", () => {
    const groups = groupByProject([
      scan("s1", "/work/a", 1000, 3),
      scan("s2", "/work/b", 2000, 5),
      scan("s3", "/work/a", 3000, 7),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.targetDir).toBe("/work/a");
    expect(groups[0]?.scans.map((entry) => entry.id)).toEqual(["s3", "s1"]);
    expect(groups[0]?.delta).toBe(4);
  });

  it("leaves the delta empty for a single scan", () => {
    const groups = groupByProject([scan("s1", "/work/a", 1000, 3)]);
    expect(groups[0]?.delta).toBeNull();
  });
});

describe("deltaLabel", () => {
  it("names the direction with a glyph and words", () => {
    expect(deltaLabel(null)).toEqual({ glyph: "·", text: "first scan" });
    expect(deltaLabel(0).text).toBe("same as previous");
    expect(deltaLabel(12)).toEqual({ glyph: "▲", text: "+12 vs previous" });
    expect(deltaLabel(-3).glyph).toBe("▼");
  });
});
