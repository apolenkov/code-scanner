import { rm } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { defaultWorkDir, parseArgs } from "./measure-options.js";

describe("benchmark options", () => {
  it("uses product defaults and the repository evidence path", () => {
    expect(parseArgs([], "/repo")).toEqual({
      workDir: undefined,
      threshold: 0.2,
      seed: 2301,
      count: 180,
      withOss: true,
      label: undefined,
      gateUrl: "http://127.0.0.1:8010",
      gateModel: "kev-latest",
      gateSnapshot: "6cfce5c2fa4b4bd64026336ab649c5ca78857d52",
      evidence: join("/repo", "docs", "evidence", "pi-gate-stage-1.md"),
      gateConcurrency: 4,
    });
  });

  it("reads every flag", () => {
    expect(
      parseArgs(
        [
          "--work-dir",
          "/w",
          "--label",
          "L",
          "--gate-url",
          "http://g.test",
          "--gate-model",
          "m",
          "--gate-snapshot",
          "snap",
          "--evidence",
          "/e.md",
          "--threshold",
          "0.5",
          "--seed",
          "7",
          "--count",
          "30",
          "--gate-concurrency",
          "2",
          "--no-oss",
        ],
        "/repo",
      ),
    ).toEqual({
      workDir: "/w",
      threshold: 0.5,
      seed: 7,
      count: 30,
      withOss: false,
      label: "L",
      gateUrl: "http://g.test",
      gateModel: "m",
      gateSnapshot: "snap",
      evidence: "/e.md",
      gateConcurrency: 2,
    });
  });

  it("keeps defaults for flags without a value", () => {
    const trailing = (flag: string) => parseArgs([flag], "/repo");
    expect(trailing("--gate-url").gateUrl).toBe("http://127.0.0.1:8010");
    expect(trailing("--gate-model").gateModel).toBe("kev-latest");
    expect(trailing("--gate-snapshot").gateSnapshot).toHaveLength(40);
    expect(trailing("--evidence").evidence).toMatch(/pi-gate-stage-1\.md$/);
    expect(trailing("--threshold").threshold).toBeCloseTo(0.2);
    expect(trailing("--seed").seed).toBe(2301);
    expect(trailing("--count").count).toBe(180);
    expect(trailing("--gate-concurrency").gateConcurrency).toBe(4);
    expect(trailing("--work-dir").workDir).toBeUndefined();
    expect(trailing("--label").label).toBeUndefined();
  });

  it.each([
    ["--threshold", "1.5"],
    ["--threshold", "-0.1"],
    ["--threshold", "abc"],
    ["--seed", "1.5"],
    ["--count", "0"],
    ["--gate-concurrency", "0"],
    ["--gate-concurrency", "x"],
  ])("rejects %s %s", (flag, value) => {
    expect(() => parseArgs([flag, value], "/repo")).toThrow(
      "measure: invalid numeric option",
    );
  });
});

describe("defaultWorkDir", () => {
  it("creates a fresh temporary directory per call", async () => {
    const first = await defaultWorkDir();
    const second = await defaultWorkDir();
    try {
      expect(first).not.toBe(second);
      expect(first).toContain("pi-gate-benchmark-");
    } finally {
      await rm(first, { recursive: true, force: true });
      await rm(second, { recursive: true, force: true });
    }
  });
});
