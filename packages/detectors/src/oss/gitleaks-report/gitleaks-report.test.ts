import type * as nodeFs from "node:fs";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof nodeFs>();
  return {
    ...real,
    openSync: vi.fn(real.openSync),
    fstatSync: vi.fn(real.fstatSync),
    statSync: vi.fn(real.statSync),
    readFileSync: vi.fn(real.readFileSync),
    closeSync: vi.fn(real.closeSync),
  };
});

import type { GitleaksFileFinding } from "./gitleaks-report.js";
import { ambiguityNote, parseReport, parseReportDetailed } from "./gitleaks-report.js";

const root = mkdtempSync(join(tmpdir(), "gitleaks-report-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const entryOf = (File: string) => ({
  RuleID: "generic-api-key",
  File,
  StartLine: 1,
  Match: "synthetic",
});

const reportOf = (files: readonly string[]): string => {
  const reportPath = join(root, "ancestor.json");
  writeFileSync(reportPath, JSON.stringify(files.map(entryOf)));
  mkdirSync(join(root, "repo"), { recursive: true });
  return reportPath;
};

describe("parseReport — descriptor reads", () => {
  it("reads the report through one descriptor, never by path twice", () => {
    const reportPath = join(root, "report.json");
    writeFileSync(reportPath, "[]");
    vi.mocked(fs.openSync).mockClear();
    vi.mocked(fs.statSync).mockClear();
    vi.mocked(fs.readFileSync).mockClear();
    vi.mocked(fs.closeSync).mockClear();

    expect(parseReport(reportPath, root, new Set())).toEqual(new Map());

    // A path-based stat then read lets the file be swapped in between.
    expect(vi.mocked(fs.openSync)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fs.statSync)).not.toHaveBeenCalledWith(reportPath);
    expect(vi.mocked(fs.readFileSync)).not.toHaveBeenCalledWith(reportPath, expect.anything());
    // The descriptor is released on the normal path as well as on errors.
    expect(vi.mocked(fs.closeSync)).toHaveBeenCalledTimes(1);
  });

  it("rejects a report that grew after fstat", () => {
    const reportPath = join(root, "grown.json");
    writeFileSync(reportPath, "[]");
    // fstat saw an older, shorter file: the read returns more than it said.
    vi.mocked(fs.fstatSync).mockImplementationOnce(() =>
      Object.assign(fs.statSync(reportPath), { size: 1 }),
    );

    expect(() => parseReport(reportPath, root, new Set())).toThrow(/grew while being read/);
  });
});

describe("parseReport — size limit", () => {
  it("rejects a report over the size limit before reading it", () => {
    const reportPath = join(root, "huge.json");
    // Sparse file: 64 MiB + 1 byte without writing the data.
    writeFileSync(reportPath, "");
    fs.truncateSync(reportPath, 64 * 1024 * 1024 + 1);

    expect(() => parseReport(reportPath, root, new Set())).toThrow(/exceeds the size limit/);
  });

  it("reads a file of exactly the size limit — the boundary is exclusive", () => {
    const reportPath = join(root, "at-limit.json");
    writeFileSync(reportPath, "");
    fs.truncateSync(reportPath, 64 * 1024 * 1024);
    // Past the size check into the real parse, which empty content fails.
    expect(() => parseReport(reportPath, root, new Set())).toThrow(SyntaxError);
  });
});

describe("parseReport — case-twin directories", () => {
  it("keeps findings of a file staged under a case-twin directory spelling", () => {
    // `Dir/a.txt` and `dir/b.txt` share one staging directory on a
    // case-insensitive volume; gitleaks reports the spelling on disk.
    const reportPath = join(root, "twin.json");
    writeFileSync(
      reportPath,
      JSON.stringify([entryOf("repo/Dir/a.txt"), entryOf("repo/Dir/b.txt")]),
    );
    mkdirSync(join(root, "repo"), { recursive: true });

    const byFile = parseReport(reportPath, root, new Set(["Dir/a.txt", "dir/b.txt"]));

    expect([...byFile.keys()].toSorted()).toEqual(["Dir/a.txt", "dir/b.txt"]);
  });
});

describe("parseReport — case-twin resolution", () => {
  it.each([
    [["Dir/sub/a.txt", "dir/b.txt"], "repo/Dir/b.txt", "dir/b.txt"],
    [["dir/sub/a.txt", "Dir/b.txt"], "repo/dir/b.txt", "Dir/b.txt"],
  ])(
    "matches a file by folded name when a case twin is an ancestor-level directory: %j",
    (staged, reported, expected) => {
      const byFile = parseReport(reportOf([reported]), root, new Set(staged));

      expect([...byFile.keys()]).toEqual([expected]);
    },
  );

  it("flags a reported path that matches several case twins instead of dropping it silently", () => {
    const parsed = parseReportDetailed({
      reportPath: reportOf(["repo/DIR/x.txt"]),
      scanRoot: root,
      stagedPaths: new Set(["Dir/x.txt", "dir/x.txt"]),
    });
    expect(parsed.byFile.size).toBe(0);
    expect(parsed.ambiguous).toEqual(["DIR/x.txt"]);
  });
});

// One wrong or missing field each — real gitleaks entries always carry
// the full shape, so every variant below means a corrupt report.
const baseEntry = { RuleID: "generic-api-key", File: "repo/a.ts", StartLine: 1, Match: "m" };
const malformedCases: readonly unknown[] = [
  null,
  "junk",
  42,
  {},
  [],
  { File: "repo/a.ts", StartLine: 1 },
  { RuleID: "r", StartLine: 1 },
  { RuleID: "r", File: "repo/a.ts" },
  { RuleID: 1, File: "repo/a.ts", StartLine: 1 },
  { RuleID: "r", File: 5, StartLine: 1 },
  { RuleID: "r", File: "repo/a.ts", StartLine: "1" },
  { ...baseEntry, Secret: 5 },
  { ...baseEntry, Match: 5 },
  { ...baseEntry, Description: 5 },
  { ...baseEntry, EndLine: "2" },
];

const parseRaw = (raw: string): Map<string, GitleaksFileFinding[]> => {
  const reportPath = join(root, "malformed.json");
  writeFileSync(reportPath, raw);
  return parseReport(reportPath, root, new Set(["a.ts"]));
};

describe("parseReport — entry validation", () => {
  for (const entry of malformedCases) {
    it(`rejects the malformed entry ${JSON.stringify(entry)} with the typed parse error`, () => {
      expect(() => parseRaw(JSON.stringify([entry]))).toThrow(/unexpected shape/);
    });
  }

  it("rejects a report that is not an array with the typed parse error", () => {
    expect(() => parseRaw(JSON.stringify({ findings: [] }))).toThrow(/not an array/);
  });
});

const stagedFindings = (
  entries: readonly unknown[],
  staged: ReadonlySet<string> = new Set(["a.ts"]),
): Map<string, GitleaksFileFinding[]> => {
  const reportPath = join(root, "norm.json");
  writeFileSync(reportPath, JSON.stringify(entries));
  return parseReport(reportPath, root, staged);
};

describe("parseReport — finding normalization", () => {
  it("maps an unmapped rule id to credential-secret without a ruleId", () => {
    const [finding] =
      stagedFindings([
        { RuleID: "some-new-rule", File: "repo/a.ts", StartLine: 1, Match: "m" },
      ]).get("a.ts") ?? [];
    expect(finding).toMatchObject({ kind: "credential-secret", startLine: 1, endLine: 1 });
    expect(finding).not.toHaveProperty("ruleId");
  });

  it("keeps the own kind and ruleId for a corporate rule", () => {
    const entry = {
      RuleID: "corp-internal-domain",
      File: "repo/a.ts",
      StartLine: 1,
      Match: "/sample.example/",
    };
    const [finding] = stagedFindings([{ ...entry, Secret: "sample.example" }]).get("a.ts") ?? [];
    expect(finding).toMatchObject({ kind: "internal-domain", ruleId: "corp-internal-domain" });
    expect(finding?.excerpt).toBe("sample.example");
  });

  it("takes the excerpt from Match, then Secret, then an empty string", () => {
    const findings = stagedFindings([
      { RuleID: "r", File: "repo/a.ts", StartLine: 1, Secret: "sec" },
      { RuleID: "r", File: "repo/a.ts", StartLine: 2 },
    ]).get("a.ts");
    expect(findings?.map((finding) => finding.excerpt)).toEqual(["sec", ""]);
  });
});

describe("parseReport — placement of attributed findings", () => {
  it("attaches no archiveMember property to a plain-file finding", () => {
    const [finding] =
      stagedFindings([{ RuleID: "r", File: "repo/a.ts", StartLine: 1, Match: "m" }]).get("a.ts") ??
      [];
    expect(finding).not.toHaveProperty("archiveMember");
  });

  it("drops a reported path with a dotdot segment even when it lands on a staged file", () => {
    const findings = stagedFindings(
      [{ RuleID: "r", File: "repo/a/b/../c.ts", StartLine: 1, Match: "m" }],
      new Set(["a/c.ts"]),
    );
    expect(findings.size).toBe(0);
  });

  it("reports nothing ambiguous for a clean report", () => {
    const reportPath = join(root, "clean.json");
    writeFileSync(reportPath, JSON.stringify([{ RuleID: "r", File: "repo/a.ts", StartLine: 1 }]));
    const parsed = parseReportDetailed({
      reportPath,
      scanRoot: root,
      stagedPaths: new Set(["a.ts"]),
    });
    expect(parsed.byFile.size).toBe(1);
    expect(parsed.ambiguous).toEqual([]);
  });
});

describe("ambiguityNote", () => {
  it("is silent when nothing was dropped", () => {
    expect(ambiguityNote(0)).toEqual({});
  });

  it("names the dropped count in exactly one diagnostic", () => {
    expect(ambiguityNote(2)).toEqual({
      diagnostics: [
        {
          code: "oss-gitleaks-stage-collision",
          message:
            "2 gitleaks finding path(s) match several tracked paths that differ only by " +
            "case/NFC and were not attributed",
        },
      ],
    });
  });
});
