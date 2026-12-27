import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";

import { parseReport } from "./gitleaks-report.js";

const TRACKED: ReadonlySet<string> = new Set(["a.ts", "dir/b.ts"]);
const RUN = { seed: 20_260_929, numRuns: 250 };

const root = mkdtempSync(join(tmpdir(), "gitleaks-report-prop-"));
mkdirSync(join(root, "repo"));
const reportPath = join(root, "report.json");
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const parse = (raw: string) => {
  writeFileSync(reportPath, raw);
  return parseReport(reportPath, root, TRACKED);
};

/** The documented rejection: TypeError (shape) or SyntaxError (JSON). */
const parsesOrRejectsCleanly = (raw: string): boolean => {
  try {
    parse(raw);
    return true;
  } catch (error) {
    return error instanceof TypeError || error instanceof SyntaxError;
  }
};

const validEntry = fc.record(
  {
    RuleID: fc.oneof(
      fc.constantFrom("corp-internal-domain", "__proto__", "constructor"),
      fc.string(),
    ),
    File: fc.constantFrom("repo/a.ts", "repo/dir/b.ts", "repo/other.ts", ".."),
    StartLine: fc.integer({ min: 1, max: 1000 }),
    EndLine: fc.integer({ min: 1, max: 1000 }),
    Secret: fc.string(),
    Match: fc.string(),
  },
  { requiredKeys: ["RuleID", "File", "StartLine"] },
);

const holdsTrackedShape = (entries: readonly Record<string, unknown>[]): boolean => {
  const byFile = parse(JSON.stringify(entries));
  const pathsValid = [...byFile.entries()].every(
    ([path, findings]) =>
      path !== "" &&
      TRACKED.has(path) &&
      findings.every((finding) => finding.startLine >= 1 && finding.endLine >= 1),
  );
  if (!pathsValid) return false;
  const expected = entries.filter(
    (entry) => entry.File === "repo/a.ts" || entry.File === "repo/dir/b.ts",
  ).length;
  const total = [...byFile.values()].reduce((sum, list) => sum + list.length, 0);
  return total === expected;
};

const arbitraryInput = fc.oneof(
  fc.string(),
  fc.jsonValue().map((value) => JSON.stringify(value)),
  fc.array(fc.jsonValue()).map((value) => JSON.stringify(value)),
  fc.array(fc.dictionary(fc.string(), fc.jsonValue())).map((value) => JSON.stringify(value)),
);

const parseInputsTest = (): void => {
  it("never throws anything but TypeError/SyntaxError on arbitrary input", async () => {
    await expect(
      fc.assert(fc.property(arbitraryInput, parsesOrRejectsCleanly), RUN),
    ).resolves.toBeUndefined();
  });
};

const trackedPathsTest = (): void => {
  it("returns only tracked non-empty paths with spans taken from the report", async () => {
    await expect(
      fc.assert(
        fc.property(fc.array(validEntry, { maxLength: 8 }), (entries) =>
          holdsTrackedShape(entries),
        ),
        RUN,
      ),
    ).resolves.toBeUndefined();
  });
};

const holdsEndLine = (start: number, extent: number): boolean => {
  const withEnd = parse(
    JSON.stringify([{ RuleID: "r", File: "repo/a.ts", StartLine: start, EndLine: start + extent }]),
  ).get("a.ts");
  const withoutEnd = parse(
    JSON.stringify([{ RuleID: "r", File: "repo/a.ts", StartLine: start }]),
  ).get("a.ts");
  return (
    withEnd?.[0]?.startLine === start &&
    withEnd[0].endLine === start + extent &&
    withoutEnd?.[0]?.endLine === start
  );
};

const endLineTest = (): void => {
  it("defaults EndLine to StartLine and preserves an ordered span", async () => {
    await expect(
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 1000 }), fc.nat({ max: 50 }), (start, extent) =>
          holdsEndLine(start, extent),
        ),
        RUN,
      ),
    ).resolves.toBeUndefined();
  });
};

describe("parseReport properties", () => {
  parseInputsTest();
  trackedPathsTest();
  endLineTest();
});
