import { describe, expect, it } from "vitest";

import { parseGitleaksReport, parseTrufflehogReport } from "./recall-compare-parse.js";

const ROOT = "/work/corpus/repo";

const row = (file: string, start?: number, end?: number): unknown => ({
  RuleID: "generic-api-key",
  File: file,
  StartLine: start,
  EndLine: end,
});

const hit = (file: string, line?: number): string =>
  JSON.stringify({
    SourceMetadata: { Data: { Filesystem: { file, line } } },
    DetectorName: "Gitlab",
  });

const mapsRowTest = (): void => {
  it("maps a row to a credential finding with the line span", () => {
    expect(
      parseGitleaksReport(JSON.stringify([row("config/app.json", 7, 9)]), ROOT, "gitleaks"),
    ).toEqual([
      {
        kind: "credential-secret",
        paths: ["config/app.json"],
        detectors: ["gitleaks"],
        span: { startLine: 7, endLine: 9 },
      },
    ]);
  });
};

const relativePathsTest = (): void => {
  it("makes the path corpus-relative whatever form the tool printed", () => {
    const report = JSON.stringify([
      row(`${ROOT}/a/b.env`, 1, 1),
      row("./c.env", 2, 2),
      row(String.raw`d\e.env`, 3, 3),
    ]);
    expect(parseGitleaksReport(report, ROOT, "gitleaks").flatMap((f) => f.paths)).toEqual([
      "a/b.env",
      "c.env",
      "d/e.env",
    ]);
  });
};

const archivePathsTest = (): void => {
  it("counts a file inside an archive for the archive itself", () => {
    const report = JSON.stringify([
      row("blobs/bundle.zip!inner/notes.txt", 4, 4),
      row("blobs/report.DOCX!word/document.xml", 8, 8),
      row("blobs/bundle.tar.zst!notes.txt", 5, 5),
      row("blobs/outer.zip!inner.zip!deep.txt", 6, 6),
      row("docs/what!now.md", 1, 1),
      row("zip!target", 2, 2),
      row(String.raw`blobs\pack.zip!inner\notes.txt`, 3, 3),
    ]);
    expect(parseGitleaksReport(report, ROOT, "gitleaks").flatMap((f) => f.paths)).toEqual([
      "blobs/bundle.zip",
      "blobs/report.DOCX",
      "blobs/bundle.tar.zst",
      "blobs/outer.zip",
      "docs/what!now.md",
      "zip!target",
      "blobs/pack.zip",
    ]);
  });
};

const windowsRootTest = (): void => {
  it("strips a Windows-style scanned root", () => {
    const report = JSON.stringify([row(String.raw`C:\work\repo\a.zip!b.txt`, 1, 1)]);
    expect(
      parseGitleaksReport(report, String.raw`C:\work\repo`, "gitleaks").flatMap((f) => f.paths),
    ).toEqual(["a.zip"]);
  });
};

const noLineTest = (): void => {
  it("keeps a row without a line, without a span", () => {
    const [finding] = parseGitleaksReport(
      JSON.stringify([row("x.env"), row("y.env", 0, 0)]),
      ROOT,
      "gitleaks",
    );
    expect(finding).toEqual({
      kind: "credential-secret",
      paths: ["x.env"],
      detectors: ["gitleaks"],
    });
  });
};

const endBeforeStartTest = (): void => {
  it("widens an end line that is before the start line", () => {
    const [finding] = parseGitleaksReport(JSON.stringify([row("x.env", 5, 2)]), ROOT, "gitleaks");
    expect(finding?.span).toEqual({ startLine: 5, endLine: 5 });
  });
};

const emptyReportTest = (): void => {
  it("treats an empty report file as no leaks and rejects a non-array", () => {
    expect(parseGitleaksReport("", ROOT, "gitleaks")).toEqual([]);
    expect(() => parseGitleaksReport("{}", ROOT, "gitleaks")).toThrow("not an array");
  });
};

const missingFileTest = (): void => {
  it("skips rows without a file name", () => {
    expect(parseGitleaksReport(JSON.stringify([{ RuleID: "x" }, 3]), ROOT, "g")).toEqual([]);
  });
};

const trufflehogRowsTest = (): void => {
  it("reads the file and line of filesystem rows", () => {
    expect(parseTrufflehogReport(hit("ci/pipeline.yaml", 9), ROOT, "trufflehog")).toEqual([
      {
        kind: "credential-secret",
        paths: ["ci/pipeline.yaml"],
        detectors: ["trufflehog"],
        span: { startLine: 9, endLine: 9 },
      },
    ]);
  });
};

const trufflehogNoiseTest = (): void => {
  it("skips log lines, broken JSON and rows of other sources", () => {
    const report = [
      "2026-12-06 INFO scanning",
      "{not json",
      JSON.stringify({ SourceMetadata: { Data: { Git: { file: "x" } } } }),
      hit("a.env", 1),
      "",
    ].join("\n");
    expect(parseTrufflehogReport(report, ROOT, "trufflehog").flatMap((f) => f.paths)).toEqual([
      "a.env",
    ]);
  });
};

const trufflehogNoLineTest = (): void => {
  it("keeps a trufflehog row without a line, without a span", () => {
    const [finding] = parseTrufflehogReport(hit(`${ROOT}/z.env`), ROOT, "trufflehog");
    expect(finding).toEqual({
      kind: "credential-secret",
      paths: ["z.env"],
      detectors: ["trufflehog"],
    });
  });
};

describe("parseGitleaksReport", () => {
  mapsRowTest();
  relativePathsTest();
  archivePathsTest();
  windowsRootTest();
  noLineTest();
  endBeforeStartTest();
  emptyReportTest();
  missingFileTest();
});

describe("parseTrufflehogReport", () => {
  trufflehogRowsTest();
  trufflehogNoiseTest();
  trufflehogNoLineTest();
});
