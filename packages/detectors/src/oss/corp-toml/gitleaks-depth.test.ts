import { describe, expect, it } from "vitest";

import type { DepthSkip, ErrSkip } from "./gitleaks-depth.js";
import {
  incompleteArchivesFromDepth,
  incompletePathsFromErr,
  parseDepthSkipped,
  parseErrSkipped,
} from "./gitleaks-depth.js";

const depthFrom = (
  depth: DepthSkip,
  scanRoot: string,
  stagedPaths: ReadonlySet<string>,
): ReadonlySet<string> => incompleteArchivesFromDepth({ depth, scanRoot, stagedPaths });

const errFrom = (
  err: ErrSkip,
  scanRoot: string,
  stagedPaths: ReadonlySet<string>,
): ReadonlySet<string> => incompletePathsFromErr({ err, scanRoot, stagedPaths });

const depthLine = (path: string): string =>
  `2:54PM WRN skipping archive: exceeds max archive depth max_archive_depth=2 path=${path}`;

const parsedepthskipped_t1 = (): void => {
  it("reads an unquoted depth path", () => {
    expect(parseDepthSkipped(depthLine("deep.zip!mid.zip!inner.zip"))).toEqual({
      paths: ["deep.zip!mid.zip!inner.zip"],
      unparsable: false,
    });
  });
};

const parsedepthskipped_t2 = (): void => {
  it("reads a quoted depth path with spaces", () => {
    expect(parseDepthSkipped(depthLine('"with space.zip!m i d.zip!inner.zip"'))).toEqual({
      paths: ["with space.zip!m i d.zip!inner.zip"],
      unparsable: false,
    });
  });
};

const parsedepthskipped_t3 = (): void => {
  it("reads an escaped quote in a quoted depth path", () => {
    expect(parseDepthSkipped(depthLine(String.raw`"q\"uote.zip!m i d.zip!inner.zip"`))).toEqual({
      paths: ['q"uote.zip!m i d.zip!inner.zip'],
      unparsable: false,
    });
  });
};

const parsedepthskipped_t4 = (): void => {
  it("reads a depth path wrapped in ANSI colours", () => {
    expect(
      parseDepthSkipped(`\u001B[33m${depthLine("deep.zip!mid.zip!inner.zip")}\u001B[0m`),
    ).toEqual({
      paths: ["deep.zip!mid.zip!inner.zip"],
      unparsable: false,
    });
  });
};

const parsedepthskipped_t5 = (): void => {
  it("flags a depth line without a path", () => {
    expect(
      parseDepthSkipped(
        "2:54PM WRN skipping archive: exceeds max archive depth max_archive_depth=2",
      ),
    ).toEqual({ paths: [], unparsable: true });
  });
};

const parsedepthskipped_t6 = (): void => {
  it("flags a malformed quoted depth path", () => {
    expect(parseDepthSkipped(depthLine('"unterminated.zip!inner.zip'))).toEqual({
      paths: [],
      unparsable: true,
    });
  });
};

describe("parseDepthSkipped", () => {
  parsedepthskipped_t1();
  parsedepthskipped_t2();
  parsedepthskipped_t3();
  parsedepthskipped_t4();
  parsedepthskipped_t5();
  parsedepthskipped_t6();
});

const depthSkipOf = (path: string): DepthSkip => ({ paths: [path], unparsable: false });

const incompletearchivesfromdepth_t1 = (): void => {
  it("marks only the archive a depth path names", () => {
    expect(
      depthFrom(depthSkipOf("repo/a.zip!mid.zip!inner.zip"), "/scan", new Set(["a.zip", "b.zip"])),
    ).toEqual(new Set(["a.zip"]));
  });
};

const incompletearchivesfromdepth_t2 = (): void => {
  it("marks every staged file a path with ! in a name can mean", () => {
    expect(
      depthFrom(
        depthSkipOf("repo/release.zip!backup.zip!mid.zip!inner.zip"),
        "/scan",
        new Set(["release.zip", "release.zip!backup.zip", "other.zip"]),
      ),
    ).toEqual(new Set(["release.zip", "release.zip!backup.zip"]));
  });
};

const incompletearchivesfromdepth_t3 = (): void => {
  it.each([
    ["release.zip", "release.zip!notes.txt", true],
    ["a", "a!b.zip", false],
  ])("marks only archive names among %s and %s", (shorter, longer, both) => {
    expect(
      depthFrom(
        depthSkipOf(`repo/${longer}!mid.zip!inner.zip`),
        "/scan",
        new Set([shorter, longer, "other.zip"]),
      ),
    ).toEqual(new Set(both ? [shorter, longer] : [longer]));
  });
};

const incompletearchivesfromdepth_t4 = (): void => {
  it("marks a named file without an archive name, and every archive", () => {
    expect(
      depthFrom(
        depthSkipOf("repo/data.bin!mid.zip!inner.zip"),
        "/scan",
        new Set(["data.bin", "a.zip"]),
      ),
    ).toEqual(new Set(["data.bin", "a.zip"]));
  });
};

describe("incompleteArchivesFromDepth", () => {
  incompletearchivesfromdepth_t1();
  incompletearchivesfromdepth_t2();
  incompletearchivesfromdepth_t3();
  incompletearchivesfromdepth_t4();
});

const errLine = (path: string, message = "could not create tmp file"): string =>
  `7:48AM ERR ${message} path=${path}`;

const parseerrskipped_t1 = (): void => {
  it("reads an ERR path and the copy-failure reason", () => {
    expect(
      parseErrSkipped(errLine("repo/x.tar.gz!big.zip", "could not copy archive file")),
    ).toEqual({
      paths: ["repo/x.tar.gz!big.zip"],
      unparsable: false,
      copyFailed: true,
    });
  });
};

const parseerrskipped_t2 = (): void => {
  it("keeps other ERR lines without the size-limit reason", () => {
    expect(parseErrSkipped(errLine("repo/x"))).toEqual({
      paths: ["repo/x"],
      unparsable: false,
      copyFailed: false,
    });
  });
};

const parseerrskipped_t3 = (): void => {
  it("flags an ERR line without a path", () => {
    expect(parseErrSkipped("7:48AM ERR could not create tmp file")).toEqual({
      paths: [],
      unparsable: true,
      copyFailed: false,
    });
  });
};

const parseerrskipped_t4 = (): void => {
  it("ignores WRN and INF lines", () => {
    expect(parseErrSkipped("7:48AM WRN warning\n7:48AM INF info")).toBeUndefined();
  });
};

describe("parseErrSkipped", () => {
  parseerrskipped_t1();
  parseerrskipped_t2();
  parseerrskipped_t3();
  parseerrskipped_t4();
});

const errSkipOf = (path: string): ErrSkip => ({
  paths: [path],
  unparsable: false,
  copyFailed: true,
});

const incompletepathsfromerr_t1 = (): void => {
  it("marks only the outer archive an entry path names", () => {
    expect(
      errFrom(
        errSkipOf("repo/x.tar.gz!big.zip"),
        "/scan",
        new Set(["x.tar.gz", "other.zip", "plain.txt"]),
      ),
    ).toEqual(new Set(["x.tar.gz"]));
  });
};

const incompletepathsfromerr_t2 = (): void => {
  it("marks a named plain file and nothing else", () => {
    expect(errFrom(errSkipOf("repo/src/a.ts"), "/scan", new Set(["a.zip", "src/a.ts"]))).toEqual(
      new Set(["src/a.ts"]),
    );
  });
};

const incompletepathsfromerr_t3 = (): void => {
  it("fails closed over every archive for an unnamed line", () => {
    expect(
      errFrom(
        { paths: [], unparsable: true, copyFailed: false },
        "/scan",
        new Set(["a.zip", "b.zip", "plain.txt"]),
      ),
    ).toEqual(new Set(["a.zip", "b.zip"]));
  });
};

const incompletepathsfromerr_t4 = (): void => {
  it("fails closed over every staged file when the run has no archive", () => {
    expect(
      errFrom(
        { paths: [], unparsable: true, copyFailed: false },
        "/scan",
        new Set(["a.txt", "b.txt"]),
      ),
    ).toEqual(new Set(["a.txt", "b.txt"]));
  });
};

describe("incompletePathsFromErr", () => {
  incompletepathsfromerr_t1();
  incompletepathsfromerr_t2();
  incompletepathsfromerr_t3();
  incompletepathsfromerr_t4();
});
