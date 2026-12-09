import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { parseReport, reportedCutLimit } from "./gitleaks-report.js";

const root = mkdtempSync(join(tmpdir(), "gitleaks-report-archive-"));
mkdirSync(join(root, "repo"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let counter = 0;
const reportOf = (...files: readonly string[]): string => {
  counter += 1;
  const reportPath = join(root, `report-${String(counter)}.json`);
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

const keysOf = (byFile: ReadonlyMap<string, unknown>): string[] => [
  ...byFile.keys(),
];

describe("parseReport — archive entries", () => {
  it("attributes a finding inside an archive to the archive file", () => {
    const byFile = parseReport(
      reportOf("repo/a.zip!inner/secret.txt"),
      root,
      new Set(["a.zip"]),
    );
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

  it("attributes the entry of a same-named nested archive to the outer file", () => {
    const byFile = parseReport(
      reportOf("repo/release.zip!backup.zip!secret.txt"),
      root,
      new Set(["release.zip", "release.zip!backup.zip"]),
    );
    expect(keysOf(byFile)).toEqual(["release.zip"]);
    expect(byFile.get("release.zip")?.[0]?.archiveMember).toBe(
      "backup.zip!secret.txt",
    );
  });

  it("maps the staged name back to the tracked path", () => {
    const byFile = parseReport(
      reportOf("repo/docs/x.docx.zip!word/document.xml"),
      root,
      new Set(["docs/x.docx.zip"]),
      [],
      new Map([["docs/x.docx.zip", "docs/x.docx"]]),
    );
    expect(keysOf(byFile)).toEqual(["docs/x.docx"]);
    expect(byFile.get("docs/x.docx")?.[0]?.archiveMember).toBe(
      "word/document.xml",
    );
  });

  it("maps a renamed file without an archive tail", () => {
    const byFile = parseReport(
      reportOf("repo/b/blob.bin.codescan.txt"),
      root,
      new Set(["b/blob.bin.codescan.txt"]),
      [],
      new Map([["b/blob.bin.codescan.txt", "b/blob.bin"]]),
    );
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

  it("prefers the exact staged path over a shorter cut", () => {
    const byFile = parseReport(
      reportOf("repo/a!b.zip"),
      root,
      new Set(["a", "a!b.zip"]),
    );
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

  it("survives a junk tail (absolute paths, many bangs, a huge name)", () => {
    const junk = `repo/a.7z!${"!".repeat(5000)}/etc/passwd!${"x".repeat(100_000)}`;
    const byFile = parseReport(
      reportOf("repo/a.7z!/abs/path/inner.txt", junk),
      root,
      new Set(["a.7z"]),
    );
    expect(byFile.get("a.7z")).toHaveLength(2);
    expect(byFile.get("a.7z")?.[0]?.archiveMember).toBe("/abs/path/inner.txt");
    expect(byFile.get("a.7z")?.[1]?.archiveMember?.length).toBeLessThanOrEqual(
      256,
    );
  });

  it("drops a finding whose prefix is not a staged file", () => {
    const byFile = parseReport(
      reportOf("repo/unknown.zip!inner", "repo/../escape.zip!inner"),
      root,
      new Set(["a.zip"]),
    );
    expect(byFile.size).toBe(0);
  });

  it("flags a bang prefix that matches several case twins", () => {
    const ambiguous: string[] = [];
    const byFile = parseReport(
      reportOf("repo/DIR/a.zip!inner"),
      root,
      new Set(["Dir/a.zip", "dir/a.zip"]),
      ambiguous,
    );
    expect(byFile.size).toBe(0);
    expect(ambiguous).toEqual(["DIR/a.zip"]);
  });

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

  it("still finds a staged archive whose own name holds more bangs than any fixed cut", () => {
    const name = `${"a!".repeat(20)}b.zip`;
    const byFile = parseReport(
      reportOf(`repo/${name}!mid.zip!deep/p`),
      root,
      new Set([name]),
    );
    expect(keysOf(byFile)).toEqual([name]);
    expect(byFile.get(name)?.[0]?.archiveMember).toBe("mid.zip!deep/p");
  });
});

describe("reportedCutLimit", () => {
  it("takes a very long staged set", () => {
    const staged = new Set(
      Array.from({ length: 200_000 }, (_, index) => `f${String(index)}.br`),
    );
    staged.add("a!b!c.zip");

    expect(reportedCutLimit(staged, "/scan")).toBe(3);
  });
});
