import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import type { DetectorInput, DetectorResult } from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OssExecFileFn } from "./gitleaks-exec.js";
import { createOssDetector } from "./oss.detector.js";

vi.mock("./gitleaks-binary.js", () => ({
  resolveGitleaksBinary: () => ({
    path: "/fake/gitleaks",
    sha256: "a".repeat(64),
  }),
}));

const workspaces: string[] = [];

const makeWorkspace = (names: readonly string[]) => {
  const root = mkdtempSync(join(tmpdir(), "oss-depth-"));
  workspaces.push(root);
  const repoRoot = join(root, "repo");
  const tmpDir = join(root, "tmp");
  mkdirSync(repoRoot);
  mkdirSync(tmpDir);
  for (const name of names) writeFileSync(join(repoRoot, name), "content");
  return { repoRoot, tmpDir };
};

const findStaged = (dir: string, name: string): string | undefined => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findStaged(full, name);
      if (nested !== undefined) return nested;
    } else if (entry.name === name) {
      return full;
    }
  }
  return undefined;
};

const reportEntry = (
  cwd: string,
  name: string,
): { RuleID: string; File: string; StartLine: number; Match: string } => {
  const found = findStaged(cwd, name);
  if (found === undefined) throw new Error("staged file not found");
  const file = relative(cwd, found).replaceAll("\\", "/");
  return {
    RuleID: "generic-api-key",
    File: name.endsWith(".zip") ? `${file}!note.txt` : file,
    StartLine: 1,
    Match: "secret",
  };
};

const execOf =
  (
    names: readonly string[],
    depthPath: (deepRelative: string) => string,
  ): OssExecFileFn =>
  (_file, args, options) => {
    const { cwd } = options;
    const reportIndex = args.indexOf("--report-path");
    const reportPath = args[reportIndex + 1] ?? "";
    writeFileSync(
      reportPath,
      JSON.stringify(names.map((name) => reportEntry(cwd, name))),
    );
    const deep = reportEntry(cwd, "deep.zip");
    const deepRelative = deep.File.includes("!")
      ? deep.File.slice(0, deep.File.indexOf("!"))
      : deep.File;
    const log =
      "2:54PM WRN skipping archive: exceeds max archive depth " +
      `max_archive_depth=2 path=${depthPath(deepRelative)}`;
    return Promise.resolve({ stdout: "", stderr: log });
  };

const scan = async (
  detector: ReturnType<typeof createOssDetector>,
  path: string,
) =>
  detector.scan({
    signal: new AbortController().signal,
    item: { path, text: "" },
  } as unknown as DetectorInput);

const foundIn = (result: DetectorResult) =>
  result.status === "skipped" ? [] : (result.findings ?? []);

afterEach(() => {
  for (const dir of workspaces.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("oss detector archive depth", () => {
  it("marks the deep archive incomplete and leaves shallower files ok", async () => {
    const names = ["deep.zip", "shallow.zip", "plain.txt"];
    const workspace = makeWorkspace(names);
    const detector = createOssDetector({
      repoRoot: workspace.repoRoot,
      trackedPaths: new Set(names),
      tmpDir: workspace.tmpDir,
      tools: ["gitleaks"],
      exec: execOf(names, (deep) => `${deep}!mid.zip!inner.zip`),
    });

    const deep = await scan(detector, "deep.zip");
    const shallow = await scan(detector, "shallow.zip");
    const plain = await scan(detector, "plain.txt");
    await detector.close();

    expect(deep).toMatchObject({
      status: "error",
      code: "oss-gitleaks-incomplete",
    });
    expect(foundIn(deep)).toHaveLength(1);
    expect(shallow).toMatchObject({ status: "ok" });
    expect(foundIn(shallow)).toHaveLength(1);
    expect(plain).toMatchObject({ status: "ok" });
    expect(foundIn(plain)).toHaveLength(1);
  });

  it("fails closed for every archive when a depth path is unmappable", async () => {
    const names = ["deep.zip", "shallow.zip", "plain.txt"];
    const workspace = makeWorkspace(names);
    const detector = createOssDetector({
      repoRoot: workspace.repoRoot,
      trackedPaths: new Set(names),
      tmpDir: workspace.tmpDir,
      tools: ["gitleaks"],
      exec: execOf(names, () => "missing.zip!mid.zip!inner.zip"),
    });

    const deep = await scan(detector, "deep.zip");
    const shallow = await scan(detector, "shallow.zip");
    const plain = await scan(detector, "plain.txt");
    await detector.close();

    expect(deep).toMatchObject({
      status: "error",
      code: "oss-gitleaks-incomplete",
    });
    expect(shallow).toMatchObject({
      status: "error",
      code: "oss-gitleaks-incomplete",
    });
    expect(plain).toMatchObject({ status: "ok" });
  });

  it("marks only the file an ERR line names, not the rest of the run", async () => {
    const names = ["x.tar.gz", "other.zip", "plain.txt"];
    const workspace = makeWorkspace(names);
    const detector = createOssDetector({
      repoRoot: workspace.repoRoot,
      trackedPaths: new Set(names),
      tmpDir: workspace.tmpDir,
      tools: ["gitleaks"],
      exec: (_file, args, options) => {
        const reportIndex = args.indexOf("--report-path");
        writeFileSync(
          args[reportIndex + 1] ?? "",
          JSON.stringify([reportEntry(options.cwd, "plain.txt")]),
        );
        return Promise.resolve({
          stdout: "",
          stderr:
            "7:48AM ERR could not copy archive file path=repo/x.tar.gz!big.zip",
        });
      },
    });

    const named = await scan(detector, "x.tar.gz");
    const other = await scan(detector, "other.zip");
    const plain = await scan(detector, "plain.txt");
    await detector.close();

    expect(named).toMatchObject({
      status: "error",
      code: "oss-gitleaks-incomplete",
    });
    expect(named.status === "skipped" ? [] : (named.diagnostics ?? [])).toEqual(
      [expect.objectContaining({ code: "oss-gitleaks-incomplete" })],
    );
    expect(other).toMatchObject({ status: "ok" });
    expect(other).not.toHaveProperty("diagnostics");
    expect(plain).toMatchObject({ status: "ok" });
    expect(plain).not.toHaveProperty("diagnostics");
    expect(foundIn(plain)).toHaveLength(1);
  });
});
