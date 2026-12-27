// Unit tests for the pure viewer report model.
import type { FileVerdict, Finding } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import type { ReportData } from "./model.js";
import {
  ALL_FINDINGS,
  directoryOf,
  distinct,
  fileDirectories,
  filterFiles,
  filterFindings,
  findingsForFile,
  groupFiles,
  groupFindings,
  loadReport,
  sortFindings,
} from "./model.js";

interface FindingInput {
  readonly id: string;
  readonly kind: Finding["kind"];
  readonly paths: readonly string[];
  readonly detectors: readonly Finding["detectors"][number][];
  readonly severity?: Finding["severity"];
  readonly excerpt?: string;
}

const finding = ({
  id,
  kind,
  paths,
  detectors,
  severity = "low",
  excerpt = "ab…yz [4]",
}: FindingInput): Finding => ({
  id,
  paths,
  kind,
  detectors,
  severity,
  excerpt,
  confidence: "low",
  detectorVersion: "t@1",
});

const file = (
  path: string,
  verdict: FileVerdict["verdict"],
  findingIds: readonly string[] = [],
): FileVerdict => {
  if (verdict === "skipped") return { path, verdict, reason: "binary", findingIds };
  if (verdict === "error") return { path, verdict, code: "x", findingIds };
  return { path, verdict, findingIds };
};

const filterFilesData = [
  file("src/a.ts", "flagged", ["f1"]),
  file("src/b.ts", "clean"),
  file("docs/c.md", "flagged", ["f2"]),
  file("bin/d", "skipped"),
];

const filterFindingsData = [
  finding({ id: "f1", kind: "person-name", paths: ["src/a.ts"], detectors: ["agw"] }),
  finding({
    id: "f2",
    kind: "credential-secret",
    paths: ["docs/b.md"],
    detectors: ["oss"],
    severity: "high",
  }),
  finding({
    id: "f3",
    kind: "internal-domain",
    paths: ["src/c.ts"],
    detectors: ["pi", "oss"],
    severity: "medium",
  }),
];

const verdictQueryFiles = [
  file("src/a.ts", "flagged", ["f1"]),
  file("docs/b.md", "clean"),
  file("bin/d", "skipped"),
];

const verdictQueryFindings = [
  finding({
    id: "f1",
    kind: "person-name",
    paths: ["src/a.ts"],
    detectors: ["agw"],
    severity: "low",
    excerpt: "Iv…ov [11]",
  }),
  finding({
    id: "f2",
    kind: "credential-secret",
    paths: ["docs/b.md"],
    detectors: ["oss"],
    severity: "high",
  }),
];

const groupFilesFindings = [
  finding({
    id: "f1",
    kind: "person-name",
    paths: ["src/a.ts"],
    detectors: ["agw"],
    severity: "low",
    excerpt: "Iv…ov [11]",
  }),
  finding({
    id: "f2",
    kind: "credential-secret",
    paths: ["docs/b.md", "src/a.ts"],
    detectors: ["oss"],
    severity: "high",
  }),
];

const groupFilesFiles = [
  file("src/a.ts", "flagged", ["f1", "f2"]),
  file("docs/b.md", "flagged", ["f2"]),
  file("src/c.ts", "clean"),
  file("bin/d", "skipped"),
  file("src/e.ts", "error"),
];

const groupFindingsData = [
  finding({ id: "f1", kind: "person-name", paths: ["src/a.ts"], detectors: ["agw"] }),
  finding({ id: "f2", kind: "person-name", paths: ["src/b.ts"], detectors: ["oss"] }),
  finding({ id: "f3", kind: "internal-domain", paths: ["docs/c.md"], detectors: ["pi"] }),
];

const setScanReport = (report: ReportData): void => {
  vi.stubGlobal("__SCAN_REPORT__", report);
};

const clearScanReport = (): void => {
  vi.unstubAllGlobals();
};

const testDirectoryOf = (): void => {
  expect(directoryOf("src/a.ts")).toBe("src");
  expect(directoryOf("a/b/c.ts")).toBe("a");
};

const testRootFileDirectory = (): void => {
  expect(directoryOf("README.md")).toBe(".");
};

const testFilterFilesByVerdict = (): void => {
  const out = filterFiles(filterFilesData, {
    flagged: null,
    directory: null,
    verdict: "flagged",
  });
  expect(out.map((f) => f.path)).toEqual(["src/a.ts", "docs/c.md"]);
};

const testFilterFilesByFlagAndDirectory = (): void => {
  const out = filterFiles(filterFilesData, {
    flagged: true,
    directory: "src",
    verdict: null,
  });
  expect(out.map((f) => f.path)).toEqual(["src/a.ts"]);
};

const testFilterFilesEmpty = (): void => {
  expect(
    filterFiles(filterFilesData, { flagged: null, directory: null, verdict: null }),
  ).toHaveLength(4);
};

const testFilterByKind = (): void => {
  expect(
    filterFindings(filterFindingsData, { ...ALL_FINDINGS, kind: "person-name" }).map((f) => f.id),
  ).toEqual(["f1"]);
};

const testFilterByDetector = (): void => {
  expect(
    filterFindings(filterFindingsData, { ...ALL_FINDINGS, detector: "oss" }).map((f) => f.id),
  ).toEqual(["f2", "f3"]);
};

const testFilterByDirectory = (): void => {
  expect(
    filterFindings(filterFindingsData, { ...ALL_FINDINGS, directory: "docs" }).map((f) => f.id),
  ).toEqual(["f2"]);
};

const sortDeterministicFindings = [
  finding({
    id: "low",
    kind: "person-name",
    paths: ["a.ts"],
    detectors: ["agw"],
    severity: "low",
  }),
  finding({
    id: "high-z",
    kind: "person-name",
    paths: ["z.ts"],
    detectors: ["oss"],
    severity: "high",
  }),
  finding({
    id: "high-a-agw",
    kind: "person-name",
    paths: ["a.ts"],
    detectors: ["agw"],
    severity: "high",
  }),
  finding({
    id: "high-a-oss",
    kind: "person-name",
    paths: ["a.ts"],
    detectors: ["oss"],
    severity: "high",
  }),
];

const sameStreamFindings = [
  {
    ...finding({
      id: "gitleaks",
      kind: "person-name",
      paths: ["a.ts"],
      detectors: ["oss"],
      severity: "high",
    }),
    engines: ["gitleaks"] as const,
  },
  {
    ...finding({
      id: "fio",
      kind: "person-name",
      paths: ["a.ts"],
      detectors: ["oss"],
      severity: "high",
    }),
    engines: ["fio"] as const,
  },
];

const testFilterSortDeterministic = (): void => {
  expect(filterFindings(sortDeterministicFindings, ALL_FINDINGS).map(({ id }) => id)).toEqual([
    "high-a-agw",
    "high-a-oss",
    "high-z",
    "low",
  ]);
  expect(filterFindings(sameStreamFindings, ALL_FINDINGS).map(({ id }) => id)).toEqual([
    "fio",
    "gitleaks",
  ]);
};

const testSortFindingsByKey = (): void => {
  const unsorted = [
    finding({
      id: "z-agw",
      kind: "person-name",
      paths: ["a.ts"],
      detectors: ["agw"],
      severity: "high",
    }),
    finding({
      id: "a-oss",
      kind: "person-name",
      paths: ["z.ts"],
      detectors: ["oss"],
      severity: "low",
    }),
    finding({
      id: "z-oss",
      kind: "person-name",
      paths: ["z.ts"],
      detectors: ["oss"],
      severity: "low",
    }),
  ];

  expect(sortFindings(unsorted, "file").map(({ id }) => id)).toEqual(["z-agw", "a-oss", "z-oss"]);
  expect(sortFindings(unsorted, "source").map(({ id }) => id)).toEqual(["z-agw", "a-oss", "z-oss"]);
};

const testSortUnlistedSeverity = (): void => {
  // A severity outside the union (new wire value on a stale build) must
  // land after "low", not before "high" via indexOf(-1).
  const exotic: Finding = {
    ...finding({ id: "exotic", kind: "person-name", paths: ["b.ts"], detectors: ["oss"] }),
    severity: "critical" as unknown as Finding["severity"],
  };
  const sorted = sortFindings([
    exotic,
    finding({
      id: "low",
      kind: "person-name",
      paths: ["a.ts"],
      detectors: ["oss"],
      severity: "low",
    }),
    finding({
      id: "high",
      kind: "person-name",
      paths: ["a.ts"],
      detectors: ["oss"],
      severity: "high",
    }),
  ]);
  expect(sorted.map(({ id }) => id)).toEqual(["high", "low", "exotic"]);
};

const testFilterByVerdict = (): void => {
  const flagged = filterFindings(
    verdictQueryFindings,
    { ...ALL_FINDINGS, verdict: "flagged" },
    { files: verdictQueryFiles },
  );
  expect(flagged.map((f) => f.id)).toEqual(["f1"]);
  const clean = filterFindings(
    verdictQueryFindings,
    { ...ALL_FINDINGS, verdict: "clean" },
    { files: verdictQueryFiles },
  );
  expect(clean.map((f) => f.id)).toEqual(["f2"]);
};

const testFilterByQuery = (): void => {
  expect(
    filterFindings(verdictQueryFindings, { ...ALL_FINDINGS, q: "PERSON" }).map((f) => f.id),
  ).toEqual(["f1"]);
  expect(
    filterFindings(verdictQueryFindings, { ...ALL_FINDINGS, q: "b.md" }).map((f) => f.id),
  ).toEqual(["f2"]);
  expect(
    filterFindings(verdictQueryFindings, { ...ALL_FINDINGS, q: "YZ" }).map((f) => f.id),
  ).toEqual(["f2"]);
};

const testBlankQuery = (): void => {
  expect(filterFindings(verdictQueryFindings, { ...ALL_FINDINGS, q: "" })).toHaveLength(2);
  expect(filterFindings(verdictQueryFindings, { ...ALL_FINDINGS, q: " ".repeat(3) })).toHaveLength(
    2,
  );
};

const testGroupsKeepEveryVerdict = (): void => {
  const groups = groupFiles(groupFilesFiles, groupFilesFindings, { filter: ALL_FINDINGS });
  expect(groups.map((g) => g.file?.path)).toEqual([
    "bin/d",
    "docs/b.md",
    "src/a.ts",
    "src/c.ts",
    "src/e.ts",
  ]);
  expect(groups[0]?.items).toEqual([]);
  expect(groups[3]?.items).toEqual([]);
};

const testMultiPathGrouping = (): void => {
  const groups = groupFiles(groupFilesFiles, groupFilesFindings, { filter: ALL_FINDINGS });
  expect(groups[2]?.items.map((f) => f.id)).toEqual(["f2", "f1"]);
  expect(groups[1]?.items.map((f) => f.id)).toEqual(["f2"]);
};

const testGroupFileSourceSort = (): void => {
  const sourceFindings = [
    finding({
      id: "agw",
      kind: "person-name",
      paths: ["src/a.ts"],
      detectors: ["agw"],
      severity: "high",
    }),
    finding({
      id: "oss",
      kind: "person-name",
      paths: ["src/a.ts"],
      detectors: ["oss"],
      severity: "low",
    }),
  ];
  const groups = groupFiles([file("src/a.ts", "flagged", ["agw", "oss"])], sourceFindings, {
    filter: ALL_FINDINGS,
    sortBy: "source",
  });
  expect(groups[0]?.items.map((item) => item.id)).toEqual(["agw", "oss"]);
};

const testFindingsByPathWithoutId = (): void => {
  const groups = groupFiles([file("src/z.ts", "flagged", ["f1"])], groupFilesFindings, {
    filter: ALL_FINDINGS,
  });
  expect(groups[0]?.items.map((f) => f.id)).toEqual(["f1"]);
};

const testDropsEmptiedGroups = (): void => {
  const groups = groupFiles(groupFilesFiles, groupFilesFindings, {
    filter: { ...ALL_FINDINGS, kind: "internal-domain" },
  });
  expect(groups).toEqual([]);
};

const testKeepsPathMatchedEmptiedGroup = (): void => {
  const kept = groupFiles(groupFilesFiles, groupFilesFindings, {
    filter: { ...ALL_FINDINGS, kind: "internal-domain", q: "c.ts" },
  });
  expect(kept.map((g) => g.file?.path)).toEqual(["src/c.ts"]);
  expect(kept[0]?.items).toEqual([]);

  const dropped = groupFiles(groupFilesFiles, groupFilesFindings, {
    filter: { ...ALL_FINDINGS, kind: "internal-domain", q: "no-such-thing" },
  });
  expect(dropped).toEqual([]);
};

const testKeepsQueryExcerptGroups = (): void => {
  const groups = groupFiles(groupFilesFiles, groupFilesFindings, {
    filter: { ...ALL_FINDINGS, q: "ab…yz" },
  });
  expect(groups.map((g) => g.file?.path)).toEqual(["docs/b.md", "src/a.ts"]);
  expect(groups[0]?.items.map((f) => f.id)).toEqual(["f2"]);
};

const testGroupsFilterVerdictAndDirectory = (): void => {
  expect(
    groupFiles(groupFilesFiles, groupFilesFindings, {
      filter: { ...ALL_FINDINGS, verdict: "skipped" },
    }).map((g) => g.file?.path),
  ).toEqual(["bin/d"]);
  expect(
    groupFiles(groupFilesFiles, groupFilesFindings, {
      filter: { ...ALL_FINDINGS, directory: "src" },
    }).map((g) => g.file?.path),
  ).toEqual(["src/a.ts", "src/c.ts", "src/e.ts"]);
};

const testGroupFindingsNone = (): void => {
  const groups = groupFindings(groupFindingsData, "none");
  expect(groups).toHaveLength(1);
  expect(groups[0]?.items).toHaveLength(3);
};

const testGroupFindingsByKind = (): void => {
  const groups = groupFindings(groupFindingsData, "kind");
  expect(groups.map((g) => g.key)).toEqual(["internal-domain", "person-name"]);
  expect(groups[1]?.items.map((f) => f.id)).toEqual(["f1", "f2"]);
};

const testGroupFindingsByDirectory = (): void => {
  const groups = groupFindings(groupFindingsData, "directory");
  expect(groups.map((g) => g.key)).toEqual(["docs", "src"]);
};

const testDistinct = (): void => {
  expect(distinct(["b", "a", "b"])).toEqual(["a", "b"]);
};

const testFileDirectories = (): void => {
  expect(fileDirectories([file("a.ts", "clean"), file("d/b.ts", "clean")])).toEqual([".", "d"]);
};

const testFindingsForFileIds = (): void => {
  const findings = [finding({ id: "f1", kind: "person-name", paths: ["a"], detectors: ["oss"] })];
  const out = findingsForFile(findings, file("a", "flagged", ["f1"]));
  expect(out.map((f) => f.id)).toEqual(["f1"]);
  expect(findingsForFile(findings, file("b", "clean"))).toEqual([]);
};

const testFindingsForFilePath = (): void => {
  const findings = [finding({ id: "f2", kind: "person-name", paths: ["a"], detectors: ["oss"] })];
  const out = findingsForFile(findings, file("a", "flagged", []));
  expect(out.map((f) => f.id)).toEqual(["f2"]);
};

const testLoadReportEmpty = (): void => {
  clearScanReport();
  const report = loadReport();
  expect(report.findings).toEqual([]);
  expect(report.files).toEqual([]);
};

const testLoadReportEmbedded = (): void => {
  setScanReport({
    schemaVersion: 1,
    findings: [finding({ id: "f1", kind: "person-name", paths: ["a"], detectors: ["oss"] })],
    files: [file("a", "flagged", ["f1"])],
    summary: { target: "/repo" },
  });
  const report = loadReport();
  expect(report.findings).toHaveLength(1);
  expect(report.summary?.target).toBe("/repo");
  clearScanReport();
};

describe("directoryOf", () => {
  it("returns the top-level directory", testDirectoryOf);
  it("returns '.' for a root file", testRootFileDirectory);
});

describe("filterFiles", () => {
  it("filters by verdict", testFilterFilesByVerdict);
  it("filters by flagged flag and directory", testFilterFilesByFlagAndDirectory);
  it("returns everything for the empty filter", testFilterFilesEmpty);
});

describe("filterFindings", () => {
  it("filters by kind", testFilterByKind);
  it("filters by detector membership (fused finding counts)", testFilterByDetector);
  it("filters by any-path directory", testFilterByDirectory);
  it("sorts by severity, file path, then stream deterministically", testFilterSortDeterministic);
  it("sorts findings by a selected key with deterministic tie-breakers", testSortFindingsByKey);
  it("sorts findings with an unlisted severity after the known ones", testSortUnlistedSeverity);
});

describe("filterFindings verdict and query", () => {
  it("filters findings by the verdict of their attributed files", testFilterByVerdict);
  it("matches the query against path, kind and excerpt, case-insensitive", testFilterByQuery);
  it("treats an empty or blank query as no query", testBlankQuery);
});

describe("groupFiles", () => {
  it(
    "keeps every file verdict as a group, including zero-finding files",
    testGroupsKeepEveryVerdict,
  );
  it("shows a multi-path finding under every attributed file", testMultiPathGrouping);
  it("sorts findings inside file groups by the selected source", testGroupFileSourceSort);
  it(
    "attributes findings by id even when the file path is absent from finding.paths",
    testFindingsByPathWithoutId,
  );
  it("drops file groups emptied by a kind filter", testDropsEmptiedGroups);
  it(
    "keeps an emptied group only when the file path matches a non-empty query",
    testKeepsPathMatchedEmptiedGroup,
  );
  it("keeps groups whose findings match the query on excerpt", testKeepsQueryExcerptGroups);
  it("filters groups by file verdict and directory", testGroupsFilterVerdictAndDirectory);
});

describe("groupFindings", () => {
  it("returns one unnamed group for 'none'", testGroupFindingsNone);
  it("groups by kind sorted by key", testGroupFindingsByKind);
  it("groups by directory", testGroupFindingsByDirectory);
});

describe("misc helpers", () => {
  it("distinct dedupes and sorts", testDistinct);
  it("fileDirectories covers root files as '.'", testFileDirectories);
  it("findingsForFile resolves findingIds", testFindingsForFileIds);
  it("findingsForFile also attributes by path when the id is not listed", testFindingsForFilePath);
});

describe("loadReport", () => {
  it("returns the empty report when the payload is absent", testLoadReportEmpty);
  it("reads the embedded payload", testLoadReportEmbedded);
});

it("keeps byte and literal top-level directories separate in the file filter", () => {
  const prefix = ".git/[bytes:636166e9]";
  const invalid = ".git/[bytes:636166e92f612e7473]";
  const literal = "caf\\xE9/b.ts";
  const files: readonly FileVerdict[] = [
    { path: invalid, verdict: "error", code: "file-path-encoding", findingIds: [] },
    { path: literal, verdict: "clean", findingIds: [] },
  ];
  expect(fileDirectories(files)).toContain(prefix);
  expect(fileDirectories(files)).toContain("caf\\xE9");
  expect(filterFiles(files, { directory: prefix, flagged: null, verdict: null })).toEqual([
    files[0],
  ]);
});
