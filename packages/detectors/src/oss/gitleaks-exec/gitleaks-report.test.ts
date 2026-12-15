import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    openSync: vi.fn(real.openSync),
    fstatSync: vi.fn(real.fstatSync),
    statSync: vi.fn(real.statSync),
    readFileSync: vi.fn(real.readFileSync),
  };
});

import { parseReport, parseReportDetailed } from "../gitleaks-report.js";

const root = mkdtempSync(join(tmpdir(), "gitleaks-report-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const reportOf = (files: readonly string[]): string => {
  const reportPath = join(root, "ancestor.json");
  writeFileSync(
    reportPath,
    JSON.stringify(
      files.map((File) => ({
        RuleID: "generic-api-key",
        File,
        StartLine: 1,
        Match: "synthetic",
      })),
    ),
  );
  mkdirSync(join(root, "repo"), { recursive: true });
  return reportPath;
};

const parsereport_t1 = (): void => {
  it("reads the report through one descriptor, never by path twice", () => {
    const reportPath = join(root, "report.json");
    writeFileSync(reportPath, "[]");
    vi.mocked(fs.openSync).mockClear();
    vi.mocked(fs.statSync).mockClear();
    vi.mocked(fs.readFileSync).mockClear();

    expect(parseReport(reportPath, root, new Set())).toEqual(new Map());

    // A path-based stat then read lets the file be swapped in between.
    expect(vi.mocked(fs.openSync)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fs.statSync)).not.toHaveBeenCalledWith(reportPath);
    expect(vi.mocked(fs.readFileSync)).not.toHaveBeenCalledWith(reportPath, expect.anything());
  });
};

const parsereport_t2 = (): void => {
  it("rejects a report over the size limit before reading it", () => {
    const reportPath = join(root, "huge.json");
    // Sparse file: 64 MiB + 1 byte without writing the data.
    writeFileSync(reportPath, "");
    fs.truncateSync(reportPath, 64 * 1024 * 1024 + 1);

    expect(() => parseReport(reportPath, root, new Set())).toThrow(RangeError);
  });
};

const parsereport_t3 = (): void => {
  it("keeps findings of a file staged under a case-twin directory spelling", () => {
    // `Dir/a.txt` and `dir/b.txt` share one staging directory on a
    // case-insensitive volume; gitleaks reports the spelling on disk.
    const reportPath = join(root, "twin.json");
    const entry = (File: string) => ({
      RuleID: "generic-api-key",
      File,
      StartLine: 1,
      Match: "synthetic",
    });
    writeFileSync(reportPath, JSON.stringify([entry("repo/Dir/a.txt"), entry("repo/Dir/b.txt")]));
    mkdirSync(join(root, "repo"), { recursive: true });

    const byFile = parseReport(reportPath, root, new Set(["Dir/a.txt", "dir/b.txt"]));

    expect([...byFile.keys()].toSorted()).toEqual(["Dir/a.txt", "dir/b.txt"]);
  });
};

const parsereport_t4 = (): void => {
  it("rejects a report that grew after fstat", () => {
    const reportPath = join(root, "grown.json");
    writeFileSync(reportPath, "[]");
    // fstat saw an older, shorter file: the read returns more than it said.
    vi.mocked(fs.fstatSync).mockImplementationOnce(() =>
      Object.assign(fs.statSync(reportPath), { size: 1 }),
    );

    expect(() => parseReport(reportPath, root, new Set())).toThrow(RangeError);
  });
};

const parsereport_t5 = (): void => {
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
};

const parsereport_t6 = (): void => {
  it("flags a reported path that matches several case twins instead of dropping it silently", () => {
    const parsed = parseReportDetailed({
      reportPath: reportOf(["repo/DIR/x.txt"]),
      scanRoot: root,
      stagedPaths: new Set(["Dir/x.txt", "dir/x.txt"]),
    });
    expect(parsed.byFile.size).toBe(0);
    expect(parsed.ambiguous).toEqual(["DIR/x.txt"]);
  });
};

describe("parseReport", () => {
  parsereport_t1();
  parsereport_t2();
  parsereport_t3();
  parsereport_t4();
  parsereport_t5();
  parsereport_t6();
});
