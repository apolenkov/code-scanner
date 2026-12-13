// Core boundary (openspec external-check-adapters D2): @codescan/core never
// imports an adapter package, and its remaining `agw` mentions (persisted
// stream ids, finding kind, concurrency key) may only shrink.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const CORE = "packages/core/src";

/** Ceiling of case-insensitive `agw` lines per non-test core file (01.12). */
const AGW_CEILING: Readonly<Record<string, number>> = {
  "application/detector.port.ts": 3,
  "application/fusion.service.ts": 3,
  "application/safe-diagnostic-codes.ts": 7,
  "application/scan-config.ts": 7,
  "application/scan-pack-plan.ts": 1,
  "application/scan-pipeline.ts": 2,
  "application/scan-types.ts": 2,
  "domain/finding-kind.ts": 10,
  "domain/stream-check.ts": 9,
  "domain/verdict.ts": 1,
  "infrastructure/config-file-parse.ts": 3,
};

const coreFiles = (): readonly string[] =>
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- git from the operator PATH; no shell, fixed arguments.
  execFileSync("git", ["ls-files", "-z", CORE], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\0")
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));

describe("core boundary", () => {
  it("does not import @codescan/detectors or any adapter package", () => {
    const offenders = coreFiles().filter((path) =>
      /\b(?:from|import)\b[\s(]*["'`]@codescan\/(?:detectors|history|report)/.test(
        readFileSync(join(ROOT, path), "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("mentions agw only in the allowlisted files and not more than before", () => {
    const counts: Record<string, number> = {};
    // Fixtures hold what was moved out of the tests; they never ship.
    for (const path of coreFiles().filter((p) => !p.endsWith(".fixture.ts"))) {
      const lines = readFileSync(join(ROOT, path), "utf8")
        .split("\n")
        .filter((line) => /agw/i.test(line)).length;
      if (lines > 0) counts[path.slice(CORE.length + 1)] = lines;
    }
    for (const [file, count] of Object.entries(counts)) {
      expect(AGW_CEILING[file] ?? 0, file).toBeGreaterThanOrEqual(count);
    }
  });
});
