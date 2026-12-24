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

import { makeFile, makeFinding } from "../../test-utils/fixtures.js";

const testCase12 = (): void => {
  expect(filterFindings(catalogFindings, ALL_FINDINGS)).toEqual([
    catalogFindings[1],
    catalogFindings[2],
    catalogFindings[0],
  ]);
};

const testCase13 = (): void => {
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, kind: "person-name" })).toEqual([
    catalogFindings[0],
  ]);
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, detector: "agw" })).toEqual([
    catalogFindings[1],
  ]);
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, severity: "high" })).toEqual([
    catalogFindings[1],
  ]);
};

const testCase14 = (): void => {
  const filter: FindingFilter = {
    ...ALL_FINDINGS,
    kind: "person-name",
    q: "",
  };
  expect(filterFindings(catalogFindings, filter)).toEqual([catalogFindings[0]]);
};

const testCase15 = (): void => {
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, q: "ROSTER" })).toEqual([
    catalogFindings[1],
  ]);
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, q: "example.internal" })).toEqual([
    catalogFindings[2],
  ]);
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, q: "person" })).toEqual([
    catalogFindings[0],
  ]);
};

const testCase16 = (): void => {
  const files = [
    makeFile({ path: "src/hr/payroll.ts" }),
    { path: "src/hr/roster.csv", verdict: "clean", findingIds: [] },
    { path: "docs/readme.md", verdict: "clean", findingIds: [] },
  ] satisfies FileVerdict[];
  expect(filterFindings(catalogFindings, { ...ALL_FINDINGS, verdict: "clean" }, { files })).toEqual(
    [catalogFindings[1], catalogFindings[2]],
  );
  expect(
    filterFindings(catalogFindings, { ...ALL_FINDINGS, verdict: "flagged" }, { files }),
  ).toEqual([catalogFindings[0]]);
};

const testCase17 = (): void => {
  const multi = makeFinding({ id: "9", paths: ["src/a.ts", "docs/a.md"] });
  expect(filterFindings([multi], { ...ALL_FINDINGS, directory: "docs" })).toEqual([multi]);
};

const testCase18 = (): void => {
  expect(groupFindings(groupedFindings, "none")).toEqual([
    { key: "", items: [groupedFindings[1], groupedFindings[2], groupedFindings[0]] },
  ]);
};

const testCase19 = (): void => {
  const groups = groupFindings(groupedFindings, "kind");
  expect(groups.map((g) => g.key)).toEqual(["credential-secret", "person-name"]);
  expect(groups[1]?.items.map((f) => f.id)).toEqual(["3", "1"]);
};

const testCase20 = (): void => {
  const byDetector = groupFindings(groupedFindings, "detector");
  expect(byDetector).toEqual([
    { key: "oss", items: [groupedFindings[1], groupedFindings[2], groupedFindings[0]] },
  ]);
  const bySeverity = groupFindings(groupedFindings, "severity");
  expect(bySeverity.map((g) => g.key)).toEqual(["high", "low"]);
  const byDirectory = groupFindings(
    [makeFinding({ paths: ["a/x.ts"] }), makeFinding({ paths: ["b/y.ts"] })],
    "directory",
  );
  expect(byDirectory.map((g) => g.key)).toEqual(["a", "b"]);
};

const testCase21 = (): void => {
  const filter: FileFilter = { ...ALL_FILES, verdict: "flagged" };
  expect(filterFiles(catalogFiles, filter).map((f) => f.path)).toEqual(["src/hr/payroll.ts"]);
};

const testCase22 = (): void => {
  const filter: FindingFilter = {
    ...ALL_FINDINGS,
    kind: "person-name",
    q: "roster",
  };
  expect(groupFiles(catalogFiles, [], { filter }).map((group) => group.file?.path)).toEqual([
    "src/hr/roster.csv",
  ]);
};

const catalogFindings = [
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

const groupedFindings = [
  makeFinding({ id: "1", kind: "person-name", severity: "low" }),
  makeFinding({ id: "2", kind: "credential-secret", severity: "high" }),
  makeFinding({ id: "3", kind: "person-name", severity: "high" }),
];

const catalogFiles: FileVerdict[] = [
  makeFile({ path: "src/hr/payroll.ts", findingIds: ["f1"] }),
  { path: "src/hr/roster.csv", verdict: "clean", findingIds: [] },
  { path: "docs/readme.md", verdict: "clean", findingIds: [] },
];

const testCase1 = (): void => {
  const finding = makeFinding({ id: "f1", paths: ["src/a.ts"] });
  const files: FileVerdict[] = [
    makeFile({ path: "src/a.ts", findingIds: ["f1"] }),
    { path: "src/b.ts", verdict: "clean", findingIds: [] },
  ];
  const groups = groupFiles(files, [finding], { filter: ALL_FINDINGS });
  expect(groups).toHaveLength(2);
  expect(groups[0]?.file?.path).toBe("src/a.ts");
  expect(groups[0]?.items).toEqual([finding]);
  expect(groups[1]?.items).toEqual([]);
};

const testCase2 = (): void => {
  const files: FileVerdict[] = [makeFile({ path: "z/last.ts" }), makeFile({ path: "a/first.ts" })];
  expect(groupFiles(files, [], { filter: ALL_FINDINGS }).map((g) => g.file?.path)).toEqual([
    "a/first.ts",
    "z/last.ts",
  ]);
};

const testCase3 = (): void => {
  expect(directoryOf("src/a/b.ts")).toBe("src");
  expect(directoryOf("a.ts")).toBe(".");
};

const testCase4 = (): void => {
  expect(distinct(["b", "a", "b"])).toEqual(["a", "b"]);
};

const testCase5 = (): void => {
  const a = makeFinding({ id: "a" });
  const b = makeFinding({ id: "b" });
  const file = makeFile({ path: "x", findingIds: ["b"] });
  expect(findingsForFile([a, b], file)).toEqual([b]);
};

describe("filterFindings", () => {
  it("returns all findings sorted by severity, path and source", testCase12);

  it("filters by kind, detector and severity", testCase13);

  it("keeps the kind filter when q is empty (F11)", testCase14);

  it("matches q case-insensitively against path, excerpt and kind", testCase15);

  it("filters findings by the verdict of their file", testCase16);

  it("filters by directory across all paths", testCase17);
});

describe("groupFindings", () => {
  it("returns a single group for none", testCase18);

  it("groups by kind sorted by key", testCase19);

  it("groups by detector union, severity and directory", testCase20);
});

describe("groupFiles", () => {
  it("attaches each file's findings via findingIds", testCase1);

  it("sorts file groups by path", testCase2);
});

describe("filterFiles", () => {
  it("filters by verdict", testCase21);

  it("keeps a file group when q matches its path", testCase22);
});

describe("small helpers", () => {
  it("directoryOf returns the top-level directory or .", testCase3);

  it("distinct sorts unique values", testCase4);

  it("findingsForFile selects by findingIds", testCase5);
});
