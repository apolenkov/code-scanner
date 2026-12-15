import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import { parseReport, parseReportDetailed, reportedCutLimit } from "../gitleaks-report.js";

const root = mkdtempSync(join(tmpdir(), "gitleaks-report-archive-"));
mkdirSync(join(root, "repo"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const counter = vi.fn();
const reportOf = (...files: readonly string[]): string => {
  counter();
  const reportPath = join(root, `report-${String(counter.mock.calls.length)}.json`);
  writeFileSync(
    reportPath,
    JSON.stringify(
      files.map((File) => ({
        RuleID: "aws-access-token",
        File,
        StartLine: 2,
        Match: "synthetic",
      })),
    ),
  );
  return reportPath;
};

const keysOf = (byFile: ReadonlyMap<string, unknown>): string[] => [...byFile.keys()];

const parsereport___archive_entries_t1 = (): void => {
  it("attributes a finding inside an archive to the archive file", () => {
    const byFile = parseReport(reportOf("repo/a.zip!inner/secret.txt"), root, new Set(["a.zip"]));
    expect(keysOf(byFile)).toEqual(["a.zip"]);
    expect(byFile.get("a.zip")?.[0]).toMatchObject({
      startLine: 2,
      archiveMember: "inner/secret.txt",
    });
  });
};

const parsereport___archive_entries_t2 = (): void => {
  it("takes the outermost staged archive for an archive in an archive", () => {
    const byFile = parseReport(
      reportOf(join(root, "repo", "a.zip!mid.zip!deep/p")),
      root,
      new Set(["a.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["a.zip"]);
    expect(byFile.get("a.zip")?.[0]?.archiveMember).toBe("mid.zip!deep/p");
  });
};

const parsereport___archive_entries_t3 = (): void => {
  it("attributes the entry of a same-named nested archive to the outer file", () => {
    const byFile = parseReport(
      reportOf("repo/release.zip!backup.zip!secret.txt"),
      root,
      new Set(["release.zip", "release.zip!backup.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["release.zip"]);
    expect(byFile.get("release.zip")?.[0]?.archiveMember).toBe("backup.zip!secret.txt");
  });
};

const parsereport___archive_entries_t4 = (): void => {
  it("maps the staged name back to the tracked path", () => {
    const { byFile } = parseReportDetailed({
      reportPath: reportOf("repo/docs/x.docx.zip!word/document.xml"),
      scanRoot: root,
      stagedPaths: new Set(["docs/x.docx.zip"]),
      trackedOf: new Map([["docs/x.docx.zip", "docs/x.docx"]]),
    });
    expect(keysOf(byFile)).toEqual(["docs/x.docx"]);
    expect(byFile.get("docs/x.docx")?.[0]?.archiveMember).toBe("word/document.xml");
  });
};

const parsereport___archive_entries_t5 = (): void => {
  it("maps a renamed file without an archive tail", () => {
    const { byFile } = parseReportDetailed({
      reportPath: reportOf("repo/b/blob.bin.codescan.txt"),
      scanRoot: root,
      stagedPaths: new Set(["b/blob.bin.codescan.txt"]),
      trackedOf: new Map([["b/blob.bin.codescan.txt", "b/blob.bin"]]),
    });
    expect(keysOf(byFile)).toEqual(["b/blob.bin"]);
    expect(byFile.get("b/blob.bin")?.[0]?.archiveMember).toBeUndefined();
  });
};

const parsereport___archive_entries_t6 = (): void => {
  it("finds a staged name that itself holds a bang, on the whole path or a later cut", () => {
    const byFile = parseReport(
      reportOf("repo/a!b.zip!inner", "repo/a!b.zip"),
      root,
      new Set(["a!b.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["a!b.zip"]);
    expect(byFile.get("a!b.zip")).toHaveLength(2);
  });
};

const parsereport___archive_entries_t7 = (): void => {
  it("prefers the exact staged path over a shorter cut", () => {
    const byFile = parseReport(reportOf("repo/a!b.zip"), root, new Set(["a", "a!b.zip"]));
    expect(keysOf(byFile)).toEqual(["a!b.zip"]);
  });
};

const parsereport___archive_entries_t8 = (): void => {
  it("never lets an entry name escape to another staged file", () => {
    const byFile = parseReport(
      reportOf("repo/a.zip!../../other.txt", "repo/a.zip!../other.txt"),
      root,
      new Set(["a.zip", "other.txt"]),
    );
    expect(keysOf(byFile)).toEqual(["a.zip"]);
    expect(byFile.get("a.zip")).toHaveLength(2);
  });
};

const parsereport___archive_entries_t9 = (): void => {
  it("survives a junk tail (absolute paths, many bangs, a huge name)", () => {
    const junk = `repo/a.7z!${"!".repeat(5000)}/etc/passwd!${"x".repeat(100_000)}`;
    const byFile = parseReport(
      reportOf("repo/a.7z!/abs/path/inner.txt", junk),
      root,
      new Set(["a.7z"]),
    );
    expect(byFile.get("a.7z")).toHaveLength(2);
    expect(byFile.get("a.7z")?.[0]?.archiveMember).toBe("/abs/path/inner.txt");
    expect(byFile.get("a.7z")?.[1]?.archiveMember?.length).toBeLessThanOrEqual(256);
  });
};

const parsereport___archive_entries_t10 = (): void => {
  it("drops a finding whose prefix is not a staged file", () => {
    const byFile = parseReport(
      reportOf("repo/unknown.zip!inner", "repo/../escape.zip!inner"),
      root,
      new Set(["a.zip"]),
    );
    expect(byFile.size).toBe(0);
  });
};

const parsereport___archive_entries_t11 = (): void => {
  it("flags a bang prefix that matches several case twins", () => {
    const parsed = parseReportDetailed({
      reportPath: reportOf("repo/DIR/a.zip!inner"),
      scanRoot: root,
      stagedPaths: new Set(["Dir/a.zip", "dir/a.zip"]),
    });
    expect(parsed.byFile.size).toBe(0);
    expect(parsed.ambiguous).toEqual(["DIR/a.zip"]);
  });
};

const parsereport___archive_entries_t12 = (): void => {
  it("still finds a staged archive whose own name holds more bangs than any fixed cut", () => {
    const name = `${"a!".repeat(20)}b.zip`;
    const byFile = parseReport(reportOf(`repo/${name}!mid.zip!deep/p`), root, new Set([name]));
    expect(keysOf(byFile)).toEqual([name]);
    expect(byFile.get(name)?.[0]?.archiveMember).toBe("mid.zip!deep/p");
  });
};

const backslashNameTest = (): void => {
  it.skipIf(sep === "\\")(
    "keeps a finding in a file whose name holds backslash and dots on POSIX",
    () => {
      const byFile = parseReport(
        reportOf(String.raw`repo/dir\..\x.txt`),
        root,
        new Set([String.raw`dir\..\x.txt`]),
      );
      expect(keysOf(byFile)).toEqual([String.raw`dir\..\x.txt`]);
    },
  );
};

describe("parseReport — archive entries", () => {
  parsereport___archive_entries_t1();
  parsereport___archive_entries_t2();
  parsereport___archive_entries_t3();
  parsereport___archive_entries_t4();
  parsereport___archive_entries_t5();
  parsereport___archive_entries_t6();
  parsereport___archive_entries_t7();
  parsereport___archive_entries_t8();
  parsereport___archive_entries_t9();
  parsereport___archive_entries_t10();
  parsereport___archive_entries_t11();
  parsereport___archive_entries_t12();
  backslashNameTest();
});

const reportedcutlimit_t1 = (): void => {
  it("takes a very long staged set", () => {
    const staged = new Set([
      ...Array.from({ length: 200_000 }, (_, index) => `f${String(index)}.br`),
      "a!b!c.zip",
    ]);

    expect(reportedCutLimit(staged, "/scan")).toBe(3);
  });
};

describe("reportedCutLimit", () => {
  reportedcutlimit_t1();
});
