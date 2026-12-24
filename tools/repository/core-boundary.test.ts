// Core boundary (openspec external-check-adapters D2): @codescan/core never
// imports an adapter package, and its remaining `agw` mentions (persisted
// stream ids, finding kind, concurrency key) may only shrink.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const CORE = "packages/core/src";

/** Ceiling of case-insensitive `agw` lines per non-test core file (01.12). */
const AGW_CEILING: Readonly<Record<string, number>> = {
  "application/ports/detector.port.ts": 3,
  "application/fusion-mask/fusion.service.ts": 3,
  "application/detector-outcome/safe-diagnostic-codes.ts": 7,
  "application/scan-config/scan-config.ts": 7,
  "application/scan-group/scan-pack-plan.ts": 1,
  "application/scan-group/scan-pipeline.ts": 2,
  "application/scan-result/scan-types.ts": 2,
  "domain/finding/finding-kind.ts": 10,
  "domain/verdict/stream-check.ts": 9,
  "domain/verdict/verdict.ts": 1,
  "infrastructure/config-file/config-file-parse.ts": 3,
};

const coreFiles = (): readonly string[] =>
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
    // Fixtures hold what was moved out of the tests; they never ship.
    const counts = Object.fromEntries(
      coreFiles()
        .filter((p) => !p.endsWith(".fixture.ts"))
        .map((path) => {
          const lines = readFileSync(join(ROOT, path), "utf8")
            .split("\n")
            .filter((line) => /agw/i.test(line)).length;
          return [path.slice(CORE.length + 1), lines] as const;
        })
        .filter(([, lines]) => lines > 0),
    );
    Object.entries(counts).forEach(([file, count]) => {
      expect(AGW_CEILING[file] ?? 0, file).toBeGreaterThanOrEqual(count);
    });
  });
});
