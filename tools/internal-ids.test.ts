// Public-text guard (spec repository-checks): comments and user-facing docs
// must not point at plans that are not in the repository, name internal stage
// codes or say MR. Records of decisions and fixture data keep their history.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");

const CODE_FILE = /\.(?:ts|tsx|mjs)$/u;
const DOC_FILE =
  /^(?:README[^/]*\.md|ONBOARDING\.md|CONTRIBUTING\.md|SECURITY\.md|docs\/(?:en\/)?[^/]+\.md|(?:apps|packages)\/[^/]+\/readme\.md)$/iu;
const EXEMPT =
  /^(?:docs\/(?:adr|evidence|design)\/|openspec\/|tools\/internal-ids\.test\.ts$)|\.fixture\.ts$/u;

/** C0/C1 control codes are not stage codes, so C1 is deliberately absent. */
const TRACES: readonly (readonly [string, RegExp])[] = [
  [
    "plan reference",
    /\bplan\s+(?:§|"|[CPT]\d)|\(plan:|\baudit plan\b|\bdashboard-history plan\b/iu,
  ],
  ["stage code", /\b(?:C(?:[2-9]|1\d)|P[1-9]|T1\d)\b(?![$])/u],
  ["MR", /\bMR\b/u],
];

const inScope = (path: string): boolean =>
  (CODE_FILE.test(path) || DOC_FILE.test(path)) && !EXEMPT.test(path);

const around = (line: string, at: number): string =>
  line.slice(Math.max(0, at - 30), at + 50).trim();

/** `path:line  kind "found": text around it` for every line with a trace. */
const findTraces = (path: string, text: string): string[] =>
  inScope(path)
    ? text.split("\n").flatMap((line, index) =>
        TRACES.flatMap(([kind, pattern]) => {
          const hit = pattern.exec(line);
          return hit === null
            ? []
            : [
                `${path}:${index + 1}  ${kind} "${hit[0]}": ${around(line, hit.index)}`,
              ];
        }),
      )
    : [];

const tracked = (): readonly string[] =>
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- git from the operator PATH; no shell, fixed arguments.
  execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "");

describe("public text without internal codes", () => {
  it("flags a reference to a plan that is not in the repository", () => {
    expect(
      findTraces("a.ts", "// Static surface (plan C6): serves"),
    ).toHaveLength(2);
    expect(
      findTraces("a.ts", '// contract (plan §"API surface")'),
    ).toHaveLength(1);
    expect(findTraces("a.ts", "// audit plan: validation")).toHaveLength(1);
    expect(findTraces("a.ts", '// Plan §"API surface"')).toHaveLength(1);
    expect(findTraces("a.ts", "// resume (plan: StreamKey)")).toHaveLength(1);
  });

  it("names the found word even far from the start of a long line", () => {
    const [found] = findTraces(
      "docs/usage.md",
      `${"слово ".repeat(60)}C8 и MR`,
    );
    expect(found).toContain('stage code "C8"');
    expect(found).toContain("C8 и MR");
  });

  it("covers the readme files of apps and packages", () => {
    expect(
      findTraces("packages/detectors/readme.md", "plan C6 и этап C8"),
    ).toHaveLength(2);
  });

  it.each(["C2", "C8", "C19", "P1", "P9", "T13"])(
    "flags the stage code %s as a word",
    (code) => {
      expect(findTraces("docs/usage.md", `The ${code} stage`)).toHaveLength(1);
    },
  );

  it("flags MR in prose", () => {
    expect(
      findTraces("CONTRIBUTING.md", "Open a separate MR per group"),
    ).toHaveLength(1);
  });

  it("leaves control codes, percentiles, timestamps and longer words alone", () => {
    for (const line of [
      "// strips C0 and C1 control characters",
      "// P95 latency and P99 tail",
      "const at = '2026-09-22T13:00:00Z';",
      "const hex = 'AC8F'; const word = 'PC8';",
      "const dcs = ESC + 'P1$r' + ST; // a DCS request, not a stage",
    ]) {
      expect(findTraces("a.ts", line)).toEqual([]);
    }
  });

  it("skips records of decisions, evidence, design notes, specs and fixtures", () => {
    for (const path of [
      "docs/adr/0001-c8-mvp-history-reset.md",
      "docs/evidence/recall-pi.md",
      "docs/design/2026-09-22-dashboard-brief.md",
      "openspec/specs/finding-model/spec.md",
      "packages/history/src/stored-values.fixture.ts",
      "tools/internal-ids.test.ts",
    ]) {
      expect(findTraces(path, "plan C6 and C8 and MR")).toEqual([]);
    }
  });

  it("finds no trace in the tracked tree", () => {
    const found = tracked().flatMap((path) => {
      try {
        return findTraces(path, readFileSync(resolve(ROOT, path), "utf8"));
      } catch {
        return []; // a path deleted in the working tree
      }
    });
    expect(found).toEqual([]);
  });
});
