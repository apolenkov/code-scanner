import type { FileVerdict } from "@codescan/core";
import type { FileFilter, FindingFilter } from "@codescan/viewer";
import {
  ALL_FILES,
  ALL_FINDINGS,
  directoryOf,
  distinct,
  filterFiles,
  filterFindings,
  findingsForFile,
  groupFiles,
  groupFindings,
} from "@codescan/viewer";
import { describe, expect, it } from "vitest";

import { makeFile, makeFinding } from "../test-utils/fixtures.js";

describe("filterFindings", () => {
  const findings = [
    makeFinding({ id: "1", paths: ["src/hr/payroll.ts"], kind: "person-name" }),
    makeFinding({
      id: "2",
      paths: ["src/hr/roster.csv"],
      kind: "credential-secret",
      severity: "high",
      detectors: ["oss", "agw"],
    }),
    makeFinding({
      id: "3",
      paths: ["docs/readme.md"],
      kind: "internal-domain",
      excerpt: "corp.example.internal",
    }),
  ];

  it("returns all findings sorted by severity, path and source", () => {
    expect(filterFindings(findings, ALL_FINDINGS)).toEqual([
      findings[1],
      findings[2],
      findings[0],
    ]);
  });

  it("filters by kind, detector and severity", () => {
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, kind: "person-name" }),
    ).toEqual([findings[0]]);
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, detector: "agw" }),
    ).toEqual([findings[1]]);
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, severity: "high" }),
    ).toEqual([findings[1]]);
  });

  it("keeps the kind filter when q is empty (F11)", () => {
    const filter: FindingFilter = {
      ...ALL_FINDINGS,
      kind: "person-name",
      q: "",
    };
    expect(filterFindings(findings, filter)).toEqual([findings[0]]);
  });

  it("matches q case-insensitively against path, excerpt and kind", () => {
    expect(filterFindings(findings, { ...ALL_FINDINGS, q: "ROSTER" })).toEqual([
      findings[1],
    ]);
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, q: "example.internal" }),
    ).toEqual([findings[2]]);
    expect(filterFindings(findings, { ...ALL_FINDINGS, q: "person" })).toEqual([
      findings[0],
    ]);
  });

  it("filters findings by the verdict of their file", () => {
    const files = [
      makeFile({ path: "src/hr/payroll.ts" }),
      { path: "src/hr/roster.csv", verdict: "clean", findingIds: [] },
      { path: "docs/readme.md", verdict: "clean", findingIds: [] },
    ] satisfies FileVerdict[];
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, verdict: "clean" }, files),
    ).toEqual([findings[1], findings[2]]);
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, verdict: "flagged" }, files),
    ).toEqual([findings[0]]);
  });

  it("filters by directory across all paths", () => {
    const multi = makeFinding({ id: "9", paths: ["src/a.ts", "docs/a.md"] });
    expect(
      filterFindings([multi], { ...ALL_FINDINGS, directory: "docs" }),
    ).toEqual([multi]);
  });
});

describe("groupFindings", () => {
  const findings = [
    makeFinding({ id: "1", kind: "person-name", severity: "low" }),
    makeFinding({ id: "2", kind: "credential-secret", severity: "high" }),
    makeFinding({ id: "3", kind: "person-name", severity: "high" }),
  ];

  it("returns a single group for none", () => {
    expect(groupFindings(findings, "none")).toEqual([
      { key: "", items: [findings[1], findings[2], findings[0]] },
    ]);
  });

  it("groups by kind sorted by key", () => {
    const groups = groupFindings(findings, "kind");
    expect(groups.map((g) => g.key)).toEqual([
      "credential-secret",
      "person-name",
    ]);
    expect(groups[1]?.items.map((f) => f.id)).toEqual(["3", "1"]);
  });

  it("groups by detector union, severity and directory", () => {
    const byDetector = groupFindings(findings, "detector");
    expect(byDetector).toEqual([
      { key: "oss", items: [findings[1], findings[2], findings[0]] },
    ]);
    const bySeverity = groupFindings(findings, "severity");
    expect(bySeverity.map((g) => g.key)).toEqual(["high", "low"]);
    const byDirectory = groupFindings(
      [makeFinding({ paths: ["a/x.ts"] }), makeFinding({ paths: ["b/y.ts"] })],
      "directory",
    );
    expect(byDirectory.map((g) => g.key)).toEqual(["a", "b"]);
  });
});

describe("groupFiles", () => {
  it("attaches each file's findings via findingIds", () => {
    const finding = makeFinding({ id: "f1", paths: ["src/a.ts"] });
    const files: FileVerdict[] = [
      makeFile({ path: "src/a.ts", findingIds: ["f1"] }),
      { path: "src/b.ts", verdict: "clean", findingIds: [] },
    ];
    const groups = groupFiles(files, [finding], ALL_FINDINGS);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.file?.path).toBe("src/a.ts");
    expect(groups[0]?.items).toEqual([finding]);
    expect(groups[1]?.items).toEqual([]);
  });

  it("sorts file groups by path", () => {
    const files: FileVerdict[] = [
      makeFile({ path: "z/last.ts" }),
      makeFile({ path: "a/first.ts" }),
    ];
    expect(
      groupFiles(files, [], ALL_FINDINGS).map((g) => g.file?.path),
    ).toEqual(["a/first.ts", "z/last.ts"]);
  });
});

describe("filterFiles", () => {
  const files: FileVerdict[] = [
    makeFile({ path: "src/hr/payroll.ts", findingIds: ["f1"] }),
    { path: "src/hr/roster.csv", verdict: "clean", findingIds: [] },
    { path: "docs/readme.md", verdict: "clean", findingIds: [] },
  ];

  it("filters by verdict", () => {
    const filter: FileFilter = { ...ALL_FILES, verdict: "flagged" };
    expect(filterFiles(files, filter).map((f) => f.path)).toEqual([
      "src/hr/payroll.ts",
    ]);
  });

  it("keeps a file group when q matches its path", () => {
    const filter: FindingFilter = {
      ...ALL_FINDINGS,
      kind: "person-name",
      q: "roster",
    };
    expect(
      groupFiles(files, [], filter).map((group) => group.file?.path),
    ).toEqual(["src/hr/roster.csv"]);
  });
});

describe("small helpers", () => {
  it("directoryOf returns the top-level directory or .", () => {
    expect(directoryOf("src/a/b.ts")).toBe("src");
    expect(directoryOf("a.ts")).toBe(".");
  });

  it("distinct sorts unique values", () => {
    expect(distinct(["b", "a", "b"])).toEqual(["a", "b"]);
  });

  it("findingsForFile selects by findingIds", () => {
    const a = makeFinding({ id: "a" });
    const b = makeFinding({ id: "b" });
    const file = makeFile({ path: "x", findingIds: ["b"] });
    expect(findingsForFile([a, b], file)).toEqual([b]);
  });
});
