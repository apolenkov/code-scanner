import { describe, expect, it } from "vitest";

import type { ApiFileRow } from "../api/types.js";
import { groupSpots } from "./spot-groups.js";

const row = (path: string, stream: string, code: string): ApiFileRow => ({
  path,
  sha256: "a".repeat(64),
  verdict: "error",
  errorCode: code,
  streams: { [stream]: "error", oss: "checked" },
});

describe("groupSpots", () => {
  it("collapses one stream plus one code into a single group", () => {
    const files = [
      row("a.ts", "agw", "agw-auth"),
      row("b.ts", "agw", "agw-auth"),
    ];
    const groups = groupSpots(files, 26);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.files).toHaveLength(2);
    expect(groups[0]?.headline).toContain("Anonymization gateway");
    expect(groups[0]?.headline).toContain("2 of 26 files");
  });

  it("orders setup scope before transient", () => {
    const files = [
      row("a.ts", "agw", "agw-fetch-failed"),
      row("b.ts", "agw", "agw-auth"),
    ];
    const groups = groupSpots(files, 2);
    expect(groups[0]?.code).toBe("agw-auth");
  });

  it("ignores rows without an error code", () => {
    const clean: ApiFileRow = {
      path: "c.ts",
      sha256: "a".repeat(64),
      verdict: "flagged",
      streams: { oss: "checked" },
    };
    expect(groupSpots([clean], 1)).toHaveLength(0);
  });

  it("attributes one code to its own stream, not the first error", () => {
    const both: ApiFileRow = {
      path: "both.ts",
      sha256: "a".repeat(64),
      verdict: "error",
      errorCode: "agw-auth",
      streams: { pi: "error", agw: "error" },
    };
    const groups = groupSpots([both], 1);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.stream).toBe("agw");
    expect(groups[0]?.headline).toContain("Anonymization gateway");
  });
});
