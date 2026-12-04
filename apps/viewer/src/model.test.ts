import type { FileVerdict, Finding } from "@codescan/core";
import { describe, expect, it } from "vitest";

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

const finding = (
  id: string,
  kind: Finding["kind"],
  paths: readonly string[],
  detectors: readonly Finding["detectors"][number][],
  severity: Finding["severity"] = "low",
  excerpt = "ab…yz [4]",
): Finding => ({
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
): FileVerdict =>
  verdict === "skipped"
    ? { path, verdict, reason: "binary", findingIds }
    : verdict === "error"
      ? { path, verdict, code: "x", findingIds }
      : { path, verdict, findingIds };

describe("directoryOf", () => {
  it("returns the top-level directory", () => {
    expect(directoryOf("src/a.ts")).toBe("src");
    expect(directoryOf("a/b/c.ts")).toBe("a");
  });

  it("returns '.' for a root file", () => {
    expect(directoryOf("README.md")).toBe(".");
  });
});

describe("filterFiles", () => {
  const files = [
    file("src/a.ts", "flagged", ["f1"]),
    file("src/b.ts", "clean"),
    file("docs/c.md", "flagged", ["f2"]),
    file("bin/d", "skipped"),
  ];

  it("filters by verdict", () => {
    const out = filterFiles(files, {
      flagged: null,
      directory: null,
      verdict: "flagged",
    });
    expect(out.map((f) => f.path)).toEqual(["src/a.ts", "docs/c.md"]);
  });

  it("filters by flagged flag and directory", () => {
    const out = filterFiles(files, {
      flagged: true,
      directory: "src",
      verdict: null,
    });
    expect(out.map((f) => f.path)).toEqual(["src/a.ts"]);
  });

  it("returns everything for the empty filter", () => {
    expect(
      filterFiles(files, { flagged: null, directory: null, verdict: null }),
    ).toHaveLength(4);
  });
});

describe("filterFindings", () => {
  const findings = [
    finding("f1", "person-name", ["src/a.ts"], ["agw"]),
    finding("f2", "credential-secret", ["docs/b.md"], ["oss"], "high"),
    finding("f3", "internal-domain", ["src/c.ts"], ["pi", "oss"], "medium"),
  ];

  it("filters by kind", () => {
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, kind: "person-name" }).map(
        (f) => f.id,
      ),
    ).toEqual(["f1"]);
  });

  it("filters by detector membership (fused finding counts)", () => {
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, detector: "oss" }).map(
        (f) => f.id,
      ),
    ).toEqual(["f2", "f3"]);
  });

  it("filters by any-path directory", () => {
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, directory: "docs" }).map(
        (f) => f.id,
      ),
    ).toEqual(["f2"]);
  });

  it("sorts by severity, file path, then stream deterministically", () => {
    const unsorted = [
      finding("low", "person-name", ["a.ts"], ["agw"], "low"),
      finding("high-z", "person-name", ["z.ts"], ["oss"], "high"),
      finding("high-a-agw", "person-name", ["a.ts"], ["agw"], "high"),
      finding("high-a-oss", "person-name", ["a.ts"], ["oss"], "high"),
    ];
    expect(filterFindings(unsorted, ALL_FINDINGS).map(({ id }) => id)).toEqual([
      "high-a-agw",
      "high-a-oss",
      "high-z",
      "low",
    ]);
    const sameStream = [
      {
        ...finding("gitleaks", "person-name", ["a.ts"], ["oss"], "high"),
        engines: ["gitleaks"] as const,
      },
      {
        ...finding("fio", "person-name", ["a.ts"], ["oss"], "high"),
        engines: ["fio"] as const,
      },
    ];
    expect(
      filterFindings(sameStream, ALL_FINDINGS).map(({ id }) => id),
    ).toEqual(["fio", "gitleaks"]);
  });

  it("sorts findings by a selected key with deterministic tie-breakers", () => {
    const unsorted = [
      finding("z-agw", "person-name", ["a.ts"], ["agw"], "high"),
      finding("a-oss", "person-name", ["z.ts"], ["oss"], "low"),
      finding("z-oss", "person-name", ["z.ts"], ["oss"], "low"),
    ];

    expect(sortFindings(unsorted, "file").map(({ id }) => id)).toEqual([
      "z-agw",
      "a-oss",
      "z-oss",
    ]);
    expect(sortFindings(unsorted, "source").map(({ id }) => id)).toEqual([
      "z-agw",
      "a-oss",
      "z-oss",
    ]);
  });

  it("sorts findings with an unlisted severity after the known ones", () => {
    // A severity outside the union (new wire value on a stale build) must
    // land after "low", not before "high" via indexOf(-1).
    const exotic: Finding = {
      ...finding("exotic", "person-name", ["b.ts"], ["oss"]),
      severity: "critical" as unknown as Finding["severity"],
    };
    const sorted = sortFindings([
      exotic,
      finding("low", "person-name", ["a.ts"], ["oss"], "low"),
      finding("high", "person-name", ["a.ts"], ["oss"], "high"),
    ]);
    expect(sorted.map(({ id }) => id)).toEqual(["high", "low", "exotic"]);
  });
});

describe("filterFindings verdict and query", () => {
  const files = [
    file("src/a.ts", "flagged", ["f1"]),
    file("docs/b.md", "clean"),
    file("bin/d", "skipped"),
  ];
  const findings = [
    finding("f1", "person-name", ["src/a.ts"], ["agw"], "low", "Iv…ov [11]"),
    finding("f2", "credential-secret", ["docs/b.md"], ["oss"], "high"),
  ];

  it("filters findings by the verdict of their attributed files", () => {
    const flagged = filterFindings(
      findings,
      { ...ALL_FINDINGS, verdict: "flagged" },
      files,
    );
    expect(flagged.map((f) => f.id)).toEqual(["f1"]);
    const clean = filterFindings(
      findings,
      { ...ALL_FINDINGS, verdict: "clean" },
      files,
    );
    expect(clean.map((f) => f.id)).toEqual(["f2"]);
  });

  it("matches the query against path, kind and excerpt, case-insensitive", () => {
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, q: "PERSON" }).map(
        (f) => f.id,
      ),
    ).toEqual(["f1"]);
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, q: "b.md" }).map((f) => f.id),
    ).toEqual(["f2"]);
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, q: "YZ" }).map((f) => f.id),
    ).toEqual(["f2"]);
  });

  it("treats an empty or blank query as no query", () => {
    expect(filterFindings(findings, { ...ALL_FINDINGS, q: "" })).toHaveLength(
      2,
    );
    expect(
      filterFindings(findings, { ...ALL_FINDINGS, q: " ".repeat(3) }),
    ).toHaveLength(2);
  });
});

describe("groupFiles", () => {
  const findings = [
    finding("f1", "person-name", ["src/a.ts"], ["agw"], "low", "Iv…ov [11]"),
    finding(
      "f2",
      "credential-secret",
      ["docs/b.md", "src/a.ts"],
      ["oss"],
      "high",
    ),
  ];
  const files = [
    file("src/a.ts", "flagged", ["f1", "f2"]),
    file("docs/b.md", "flagged", ["f2"]),
    file("src/c.ts", "clean"),
    file("bin/d", "skipped"),
    file("src/e.ts", "error"),
  ];

  it("keeps every file verdict as a group, including zero-finding files", () => {
    const groups = groupFiles(files, findings, ALL_FINDINGS);
    expect(groups.map((g) => g.file?.path)).toEqual([
      "bin/d",
      "docs/b.md",
      "src/a.ts",
      "src/c.ts",
      "src/e.ts",
    ]);
    expect(groups[0]?.items).toEqual([]);
    expect(groups[3]?.items).toEqual([]);
  });

  it("shows a multi-path finding under every attributed file", () => {
    const groups = groupFiles(files, findings, ALL_FINDINGS);
    expect(groups[2]?.items.map((f) => f.id)).toEqual(["f2", "f1"]);
    expect(groups[1]?.items.map((f) => f.id)).toEqual(["f2"]);
  });

  it("sorts findings inside file groups by the selected source", () => {
    const sourceFindings = [
      finding("agw", "person-name", ["src/a.ts"], ["agw"], "high"),
      finding("oss", "person-name", ["src/a.ts"], ["oss"], "low"),
    ];
    const groups = groupFiles(
      [file("src/a.ts", "flagged", ["agw", "oss"])],
      sourceFindings,
      ALL_FINDINGS,
      "source",
    );
    expect(groups[0]?.items.map((item) => item.id)).toEqual(["agw", "oss"]);
  });

  it("attributes findings by id even when the file path is absent from finding.paths", () => {
    const groups = groupFiles(
      [file("src/z.ts", "flagged", ["f1"])],
      findings,
      ALL_FINDINGS,
    );
    expect(groups[0]?.items.map((f) => f.id)).toEqual(["f1"]);
  });

  it("drops file groups emptied by a kind filter", () => {
    const groups = groupFiles(files, findings, {
      ...ALL_FINDINGS,
      kind: "internal-domain",
    });
    expect(groups).toEqual([]);
  });

  it("keeps an emptied group only when the file path matches a non-empty query", () => {
    const kept = groupFiles(files, findings, {
      ...ALL_FINDINGS,
      kind: "internal-domain",
      q: "c.ts",
    });
    expect(kept.map((g) => g.file?.path)).toEqual(["src/c.ts"]);
    expect(kept[0]?.items).toEqual([]);

    const dropped = groupFiles(files, findings, {
      ...ALL_FINDINGS,
      kind: "internal-domain",
      q: "no-such-thing",
    });
    expect(dropped).toEqual([]);
  });

  it("keeps groups whose findings match the query on excerpt", () => {
    const groups = groupFiles(files, findings, {
      ...ALL_FINDINGS,
      q: "ab…yz",
    });
    expect(groups.map((g) => g.file?.path)).toEqual(["docs/b.md", "src/a.ts"]);
    expect(groups[0]?.items.map((f) => f.id)).toEqual(["f2"]);
  });

  it("filters groups by file verdict and directory", () => {
    expect(
      groupFiles(files, findings, {
        ...ALL_FINDINGS,
        verdict: "skipped",
      }).map((g) => g.file?.path),
    ).toEqual(["bin/d"]);
    expect(
      groupFiles(files, findings, {
        ...ALL_FINDINGS,
        directory: "src",
      }).map((g) => g.file?.path),
    ).toEqual(["src/a.ts", "src/c.ts", "src/e.ts"]);
  });
});

describe("groupFindings", () => {
  const findings = [
    finding("f1", "person-name", ["src/a.ts"], ["agw"]),
    finding("f2", "person-name", ["src/b.ts"], ["oss"]),
    finding("f3", "internal-domain", ["docs/c.md"], ["pi"]),
  ];

  it("returns one unnamed group for 'none'", () => {
    const groups = groupFindings(findings, "none");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items).toHaveLength(3);
  });

  it("groups by kind sorted by key", () => {
    const groups = groupFindings(findings, "kind");
    expect(groups.map((g) => g.key)).toEqual([
      "internal-domain",
      "person-name",
    ]);
    expect(groups[1]?.items.map((f) => f.id)).toEqual(["f1", "f2"]);
  });

  it("groups by directory", () => {
    const groups = groupFindings(findings, "directory");
    expect(groups.map((g) => g.key)).toEqual(["docs", "src"]);
  });
});

describe("misc helpers", () => {
  it("distinct dedupes and sorts", () => {
    expect(distinct(["b", "a", "b"])).toEqual(["a", "b"]);
  });

  it("fileDirectories covers root files as '.'", () => {
    expect(
      fileDirectories([file("a.ts", "clean"), file("d/b.ts", "clean")]),
    ).toEqual([".", "d"]);
  });

  it("findingsForFile resolves findingIds", () => {
    const findings = [finding("f1", "person-name", ["a"], ["oss"])];
    const out = findingsForFile(findings, file("a", "flagged", ["f1"]));
    expect(out.map((f) => f.id)).toEqual(["f1"]);
    expect(findingsForFile(findings, file("b", "clean"))).toEqual([]);
  });

  it("findingsForFile also attributes by path when the id is not listed", () => {
    const findings = [finding("f2", "person-name", ["a"], ["oss"])];
    const out = findingsForFile(findings, file("a", "flagged", []));
    expect(out.map((f) => f.id)).toEqual(["f2"]);
  });
});

describe("loadReport", () => {
  it("returns the empty report when the payload is absent", () => {
    delete window.__SCAN_REPORT__;
    const report = loadReport();
    expect(report.findings).toEqual([]);
    expect(report.files).toEqual([]);
  });

  it("reads the embedded payload", () => {
    window.__SCAN_REPORT__ = {
      schemaVersion: 1,
      findings: [finding("f1", "person-name", ["a"], ["oss"])],
      files: [file("a", "flagged", ["f1"])],
      summary: { target: "/repo" },
    };
    const report = loadReport();
    expect(report.findings).toHaveLength(1);
    expect(report.summary?.target).toBe("/repo");
    delete window.__SCAN_REPORT__;
  });
});
