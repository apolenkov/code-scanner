import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import { parseReport, parseReportDetailed, reportedCutLimit } from "./gitleaks-report.js";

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

describe("parseReport — archive entry attribution", () => {
  it("attributes a finding inside an archive to the archive file", () => {
    const byFile = parseReport(reportOf("repo/a.zip!inner/secret.txt"), root, new Set(["a.zip"]));
    expect(keysOf(byFile)).toEqual(["a.zip"]);
    expect(byFile.get("a.zip")?.[0]).toMatchObject({
      startLine: 2,
      archiveMember: "inner/secret.txt",
    });
  });

  it("takes the outermost staged archive for an archive in an archive", () => {
    const byFile = parseReport(
      reportOf(join(root, "repo", "a.zip!mid.zip!deep/p")),
      root,
      new Set(["a.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["a.zip"]);
    expect(byFile.get("a.zip")?.[0]?.archiveMember).toBe("mid.zip!deep/p");
  });
});

describe("parseReport — nested and tracked archives", () => {
  it("attributes the entry of a same-named nested archive to the outer file", () => {
    const byFile = parseReport(
      reportOf("repo/release.zip!backup.zip!secret.txt"),
      root,
      new Set(["release.zip", "release.zip!backup.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["release.zip"]);
    expect(byFile.get("release.zip")?.[0]?.archiveMember).toBe("backup.zip!secret.txt");
  });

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
});

describe("parseReport — renamed staged files", () => {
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

  it("finds a staged name that itself holds a bang, on the whole path or a later cut", () => {
    const byFile = parseReport(
      reportOf("repo/a!b.zip!inner", "repo/a!b.zip"),
      root,
      new Set(["a!b.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["a!b.zip"]);
    expect(byFile.get("a!b.zip")).toHaveLength(2);
  });
});

describe("parseReport — staged path ambiguity", () => {
  it("prefers the exact staged path over a shorter cut", () => {
    const byFile = parseReport(reportOf("repo/a!b.zip"), root, new Set(["a", "a!b.zip"]));
    expect(keysOf(byFile)).toEqual(["a!b.zip"]);
  });

  it("never lets an entry name escape to another staged file", () => {
    const byFile = parseReport(
      reportOf("repo/a.zip!../../other.txt", "repo/a.zip!../other.txt"),
      root,
      new Set(["a.zip", "other.txt"]),
    );
    expect(keysOf(byFile)).toEqual(["a.zip"]);
    expect(byFile.get("a.zip")).toHaveLength(2);
  });
});

describe("parseReport — malformed archive tails", () => {
  it("survives a junk tail (absolute paths, many bangs, a huge name)", () => {
    const junk = `repo/a.7z!${"!".repeat(5000)}/etc/passwd!${"x".repeat(100_000)}`;
    const byFile = parseReport(
      reportOf("repo/a.7z!/abs/path/inner.txt", junk),
      root,
      new Set(["a.7z"]),
    );
    expect(byFile.get("a.7z")).toHaveLength(2);
    expect(byFile.get("a.7z")?.[0]?.archiveMember).toBe("/abs/path/inner.txt");
    // The bound is exact: a shorter member would silently drop tail bytes.
    expect(byFile.get("a.7z")?.[1]?.archiveMember).toHaveLength(256);
  });

  it("drops a finding whose prefix is not a staged file", () => {
    const byFile = parseReport(
      reportOf("repo/unknown.zip!inner", "repo/../escape.zip!inner"),
      root,
      new Set(["a.zip"]),
    );
    expect(byFile.size).toBe(0);
  });
});

describe("parseReport — case twins and long archive names", () => {
  it("flags a bang prefix that matches several case twins", () => {
    const parsed = parseReportDetailed({
      reportPath: reportOf("repo/DIR/a.zip!inner"),
      scanRoot: root,
      stagedPaths: new Set(["Dir/a.zip", "dir/a.zip"]),
    });
    expect(parsed.byFile.size).toBe(0);
    expect(parsed.ambiguous).toEqual(["DIR/a.zip"]);
  });

  it("still finds a staged archive whose own name holds more bangs than any fixed cut", () => {
    const name = `${"a!".repeat(20)}b.zip`;
    const byFile = parseReport(reportOf(`repo/${name}!mid.zip!deep/p`), root, new Set([name]));
    expect(keysOf(byFile)).toEqual([name]);
    expect(byFile.get(name)?.[0]?.archiveMember).toBe("mid.zip!deep/p");
  });
});

describe("parseReport — POSIX file names", () => {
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
});

describe("reportedCutLimit", () => {
  it("takes a very long staged set", () => {
    const staged = new Set([
      ...Array.from({ length: 200_000 }, (_, index) => `f${String(index)}.br`),
      "a!b!c.zip",
    ]);

    expect(reportedCutLimit(staged, "/scan")).toBe(3);
  });

  it("counts the bangs of the scan root too", () => {
    // Cut heads are reported relative to the root: a `!` there allows one
    // more safe cut as well.
    expect(reportedCutLimit(new Set(["a!b!c.zip"]), "/scan!x")).toBe(4);
  });
});
