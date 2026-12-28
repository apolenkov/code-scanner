import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FileVerdict, ScanOutcome } from "@codescan/core";
import { afterEach, expect, it } from "vitest";

import { config, ioOf } from "../exit-code/exit-code-test/scan-outcome.fixture.js";
import { assessCommand } from "../run-report/assessment.js";
import { cleanupFixtures, makeRepo } from "../test-utils/scan/scan-baseline.fixture.js";
import { assessBaselineCoverage } from "./baseline-coverage.js";
import { exitCodeFor } from "./scan-baseline.js";

afterEach(cleanupFixtures);

const files: readonly FileVerdict[] = [
  { path: "a.ts", verdict: "flagged", findingIds: ["finding-1"] },
  { path: "logo.png", verdict: "skipped", reason: "binary", findingIds: [] },
];
const complete = { checked: 1, skipped: 1, errors: 0 };
const disabled = { checked: 0, skipped: 0, errors: 0 };
const streams = ["oss", "agw"] as const;

it("does not confuse an eligible file flagged by one tool with full coverage", async () => {
  const fixture = await makeRepo({});
  const path = join(fixture.root, "base.json");
  const oldBytes = '{"version":2,"keys":[]}\n';
  await writeFile(path, oldBytes);
  const outcome = {
    status: "completed",
    files,
    findings: [],
    coverage: { oss: complete, agw: { checked: 0, skipped: 2, errors: 0 }, pi: disabled },
  } as const;
  const io = ioOf();
  const code = await exitCodeFor(
    config({ streams, noFail: true, allowCheckErrors: true }),
    outcome,
    {
      baseline: { digest: () => "a".repeat(64), writePath: path },
      suppressed: 0,
      io,
    },
  );
  expect(code).toBe(2);
  expect(io.stderr).toContain(
    "warning: baseline not written, not every selected stream checked every eligible file\n",
  );
  expect(await readFile(path, "utf8")).toBe(oldBytes);
});

it("accepts exactly the same intentional exclusion in every selected stream", () => {
  const scan = {
    status: "completed",
    files,
    coverage: { oss: complete, agw: complete, pi: disabled },
  } as const satisfies Pick<ScanOutcome, "status" | "files" | "coverage">;
  expect(assessBaselineCoverage(streams, scan, assessCommand(streams, scan))).toEqual({
    excluded: 1,
  });
});
