import { describe, expect, it } from "vitest";

import { stalledStreams } from "./stall.js";

describe("stalledStreams", () => {
  it("applies the two-minute threshold at the boundary", () => {
    const now = 1_000_000;
    expect(stalledStreams({ oss: now - 120_000 }, now, "running")).toEqual([]);
    expect(stalledStreams({ oss: now - 120_001 }, now, "running")).toEqual([
      "oss",
    ]);
  });

  it("returns no stalls without activity", () => {
    expect(stalledStreams(undefined, 1_000_000, "running")).toEqual([]);
  });

  it("flags a selected stream that never moved", () => {
    const now = 1_000_000;
    expect(stalledStreams({}, now, "running", ["pi"], now - 180_000)).toEqual([
      "pi",
    ]);
  });

  it("ignores a stream without any baseline", () => {
    expect(stalledStreams({}, 1_000_000, "running", ["pi"])).toEqual([]);
  });

  it("returns no stalls while the scan is not running", () => {
    expect(stalledStreams({ oss: 0 }, 1_000_000, "completed")).toEqual([]);
  });

  it("keeps streams with recent movement", () => {
    expect(
      stalledStreams({ oss: 1_000_000 - 60_000 }, 1_000_000, "running"),
    ).toEqual([]);
  });

  it("flags streams idle past the threshold", () => {
    expect(
      stalledStreams(
        {
          oss: 1_000_000 - 60_000,
          agw: 1_000_000 - 180_000,
        },
        1_000_000,
        "running",
      ),
    ).toEqual(["agw"]);
  });
});
