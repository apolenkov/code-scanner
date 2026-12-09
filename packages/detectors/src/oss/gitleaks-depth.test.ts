import { describe, expect, it } from "vitest";

import {
  incompleteArchivesFromDepth,
  incompletePathsFromErr,
  parseDepthSkipped,
  parseErrSkipped,
} from "./gitleaks-depth.js";

const depthLine = (path: string): string =>
  `2:54PM WRN skipping archive: exceeds max archive depth max_archive_depth=2 path=${path}`;

describe("parseDepthSkipped", () => {
  it("reads an unquoted depth path", () => {
    expect(parseDepthSkipped(depthLine("deep.zip!mid.zip!inner.zip"))).toEqual({
      paths: ["deep.zip!mid.zip!inner.zip"],
      unparsable: false,
    });
  });

  it("reads a quoted depth path with spaces", () => {
    expect(
      parseDepthSkipped(depthLine('"with space.zip!m i d.zip!inner.zip"')),
    ).toEqual({
      paths: ["with space.zip!m i d.zip!inner.zip"],
      unparsable: false,
    });
  });

  it("reads an escaped quote in a quoted depth path", () => {
    expect(
      parseDepthSkipped(
        depthLine(String.raw`"q\"uote.zip!m i d.zip!inner.zip"`),
      ),
    ).toEqual({
      paths: ['q"uote.zip!m i d.zip!inner.zip'],
      unparsable: false,
    });
  });

  it("reads a depth path wrapped in ANSI colours", () => {
    expect(
      parseDepthSkipped(
        `\u001B[33m${depthLine("deep.zip!mid.zip!inner.zip")}\u001B[0m`,
      ),
    ).toEqual({
      paths: ["deep.zip!mid.zip!inner.zip"],
      unparsable: false,
    });
  });

  it("flags a depth line without a path", () => {
    expect(
      parseDepthSkipped(
        "2:54PM WRN skipping archive: exceeds max archive depth max_archive_depth=2",
      ),
    ).toEqual({ paths: [], unparsable: true });
  });

  it("flags a malformed quoted depth path", () => {
    expect(parseDepthSkipped(depthLine('"unterminated.zip!inner.zip'))).toEqual(
      { paths: [], unparsable: true },
    );
  });
});

describe("incompleteArchivesFromDepth", () => {
  const depth = (path: string) => ({ paths: [path], unparsable: false });

  it("marks only the archive a depth path names", () => {
    expect(
      incompleteArchivesFromDepth(
        depth("repo/a.zip!mid.zip!inner.zip"),
        "/scan",
        new Set(["a.zip", "b.zip"]),
      ),
    ).toEqual(new Set(["a.zip"]));
  });

  it("marks every staged file a path with ! in a name can mean", () => {
    expect(
      incompleteArchivesFromDepth(
        depth("repo/release.zip!backup.zip!mid.zip!inner.zip"),
        "/scan",
        new Set(["release.zip", "release.zip!backup.zip", "other.zip"]),
      ),
    ).toEqual(new Set(["release.zip", "release.zip!backup.zip"]));
  });

  it.each([
    ["release.zip", "release.zip!notes.txt", true],
    ["a", "a!b.zip", false],
  ])("marks only archive names among %s and %s", (shorter, longer, both) => {
    expect(
      incompleteArchivesFromDepth(
        depth(`repo/${longer}!mid.zip!inner.zip`),
        "/scan",
        new Set([shorter, longer, "other.zip"]),
      ),
    ).toEqual(new Set(both ? [shorter, longer] : [longer]));
  });

  it("marks a named file without an archive name, and every archive", () => {
    expect(
      incompleteArchivesFromDepth(
        depth("repo/data.bin!mid.zip!inner.zip"),
        "/scan",
        new Set(["data.bin", "a.zip"]),
      ),
    ).toEqual(new Set(["data.bin", "a.zip"]));
  });
});

const errLine = (path: string, message = "could not create tmp file"): string =>
  `7:48AM ERR ${message} path=${path}`;

describe("parseErrSkipped", () => {
  it("reads an ERR path and the copy-failure reason", () => {
    expect(
      parseErrSkipped(
        errLine("repo/x.tar.gz!big.zip", "could not copy archive file"),
      ),
    ).toEqual({
      paths: ["repo/x.tar.gz!big.zip"],
      unparsable: false,
      copyFailed: true,
    });
  });

  it("keeps other ERR lines without the size-limit reason", () => {
    expect(parseErrSkipped(errLine("repo/x"))).toEqual({
      paths: ["repo/x"],
      unparsable: false,
      copyFailed: false,
    });
  });

  it("flags an ERR line without a path", () => {
    expect(parseErrSkipped("7:48AM ERR could not create tmp file")).toEqual({
      paths: [],
      unparsable: true,
      copyFailed: false,
    });
  });

  it("ignores WRN and INF lines", () => {
    expect(
      parseErrSkipped("7:48AM WRN warning\n7:48AM INF info"),
    ).toBeUndefined();
  });
});

describe("incompletePathsFromErr", () => {
  const err = (path: string) => ({
    paths: [path],
    unparsable: false,
    copyFailed: true,
  });

  it("marks only the outer archive an entry path names", () => {
    expect(
      incompletePathsFromErr(
        err("repo/x.tar.gz!big.zip"),
        "/scan",
        new Set(["x.tar.gz", "other.zip", "plain.txt"]),
      ),
    ).toEqual(new Set(["x.tar.gz"]));
  });

  it("marks a named plain file and nothing else", () => {
    expect(
      incompletePathsFromErr(
        err("repo/src/a.ts"),
        "/scan",
        new Set(["a.zip", "src/a.ts"]),
      ),
    ).toEqual(new Set(["src/a.ts"]));
  });

  it("fails closed over every archive for an unnamed line", () => {
    expect(
      incompletePathsFromErr(
        { paths: [], unparsable: true, copyFailed: false },
        "/scan",
        new Set(["a.zip", "b.zip", "plain.txt"]),
      ),
    ).toEqual(new Set(["a.zip", "b.zip"]));
  });

  it("fails closed over every staged file when the run has no archive", () => {
    expect(
      incompletePathsFromErr(
        { paths: [], unparsable: true, copyFailed: false },
        "/scan",
        new Set(["a.txt", "b.txt"]),
      ),
    ).toEqual(new Set(["a.txt", "b.txt"]));
  });
});
