import { describe, expect, it } from "vitest";

import { makeScanSummary } from "../../test-utils/fixtures.js";
import { deltaLabel, groupByProject } from "./projects.js";

const testCase1 = (): void => {
  const groups = groupByProject([
    scan({ id: "s1", targetDir: "/work/a", startedAt: 1000, findings: 3 }),
    scan({ id: "s2", targetDir: "/work/b", startedAt: 2000, findings: 5 }),
    scan({ id: "s3", targetDir: "/work/a", startedAt: 3000, findings: 7 }),
  ]);
  expect(groups).toHaveLength(2);
  expect(groups[0]?.targetDir).toBe("/work/a");
  expect(groups[0]?.scans.map((entry) => entry.id)).toEqual(["s3", "s1"]);
  expect(groups[0]?.delta).toBe(4);
};

const testCase2 = (): void => {
  const groups = groupByProject([
    scan({ id: "s1", targetDir: "/work/a", startedAt: 1000, findings: 3 }),
  ]);
  expect(groups[0]?.delta).toBeNull();
};

const testCase3 = (): void => {
  expect(deltaLabel(null)).toEqual({ glyph: "·", text: "first scan" });
  expect(deltaLabel(0).text).toBe("same as previous");
  expect(deltaLabel(12)).toEqual({ glyph: "▲", text: "+12 vs previous" });
  expect(deltaLabel(-3).glyph).toBe("▼");
};

interface ScanSpec {
  readonly id: string;
  readonly targetDir: string;
  readonly startedAt: number;
  readonly findings: number;
}

const scan = ({ id, targetDir, startedAt, findings }: ScanSpec) =>
  makeScanSummary({
    id,
    targetDir,
    repoName: targetDir.split("/").at(-1) ?? id,
    startedAt,
    counts: { findings, flagged: 0, files: 10 },
  });

describe("groupByProject", () => {
  it("groups scans by target dir with the newest first", testCase1);

  it("leaves the delta empty for a single scan", testCase2);
});

describe("deltaLabel", () => {
  it("names the direction with a glyph and words", testCase3);
});
