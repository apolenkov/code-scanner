import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import fc from "fast-check";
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

describe("parseReport properties", () => {
  it("never throws anything but TypeError/SyntaxError on arbitrary input", () => {
    const raw = fc.oneof(
      fc.string(),
      fc.jsonValue().map((value) => JSON.stringify(value)),
      fc.array(fc.jsonValue()).map((value) => JSON.stringify(value)),
      fc
        .array(fc.dictionary(fc.string(), fc.jsonValue()))
        .map((value) => JSON.stringify(value)),
    );
    expect(() =>
      fc.assert(fc.property(raw, parsesOrRejectsCleanly), RUN),
    ).not.toThrow();
  });

  it("returns only tracked non-empty paths with spans taken from the report", () => {
    expect(() =>
      fc.assert(
        fc.property(fc.array(validEntry, { maxLength: 8 }), (entries) => {
          const byFile = parse(JSON.stringify(entries));
          for (const [path, findings] of byFile) {
            if (path === "" || !TRACKED.has(path)) return false;
            for (const finding of findings) {
              if (finding.startLine < 1) return false;
              if (finding.endLine < 1) return false;
            }
          }
          const expected = entries.filter(
            (entry) =>
              entry.File === "repo/a.ts" || entry.File === "repo/dir/b.ts",
          ).length;
          const total = [...byFile.values()].reduce(
            (sum, list) => sum + list.length,
            0,
          );
          return total === expected;
        }),
        RUN,
      ),
    ).not.toThrow();
  });

  it("defaults EndLine to StartLine and preserves an ordered span", () => {
    expect(() =>
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 1000 }),
          fc.nat({ max: 50 }),
          (start, extent) => {
            const withEnd = parse(
              JSON.stringify([
                {
                  RuleID: "r",
                  File: "repo/a.ts",
                  StartLine: start,
                  EndLine: start + extent,
                },
              ]),
            ).get("a.ts");
            const withoutEnd = parse(
              JSON.stringify([
                { RuleID: "r", File: "repo/a.ts", StartLine: start },
              ]),
            ).get("a.ts");
            return (
              withEnd?.[0]?.startLine === start &&
              withEnd[0].endLine === start + extent &&
              withoutEnd?.[0]?.endLine === start
            );
          },
        ),
        RUN,
      ),
    ).not.toThrow();
  });
});
