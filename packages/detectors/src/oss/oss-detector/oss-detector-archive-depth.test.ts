import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import type { DetectorInput, DetectorResult } from "@codescan/core";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { OssExecFileFn } from "../gitleaks-run/gitleaks-exec.js";
import { createOssDetector } from "./oss.detector.js";

vi.mock("../gitleaks-run/gitleaks-binary.js", () => ({
  resolveGitleaksBinary: () => ({
    path: "/fake/gitleaks",
    sha256: "a".repeat(64),
  }),
}));

const makeWorkspace = (names: readonly string[]) => {
  const root = mkdtempSync(join(tmpdir(), "oss-depth-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const repoRoot = join(root, "repo");
  const tmpDir = join(root, "tmp");
  mkdirSync(repoRoot);
  mkdirSync(tmpDir);
  names.forEach((name) => {
    writeFileSync(join(repoRoot, name), "content");
  });
  return { repoRoot, tmpDir };
};

const findStaged = (dir: string, name: string): string | undefined =>
  readdirSync(dir, { withFileTypes: true })
    .map((entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return findStaged(full, name);
      return entry.name === name ? full : undefined;
    })
    .find((found) => found !== undefined);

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
  (names: readonly string[], depthPath: (deepRelative: string) => string): OssExecFileFn =>
  (_file, args, options) => {
    const { cwd } = options;
    const reportIndex = args.indexOf("--report-path");
    const reportPath = args[reportIndex + 1] ?? "";
    writeFileSync(reportPath, JSON.stringify(names.map((name) => reportEntry(cwd, name))));
    const deep = reportEntry(cwd, "deep.zip");
    const deepRelative = deep.File.includes("!")
      ? deep.File.slice(0, deep.File.indexOf("!"))
      : deep.File;
    const log =
      "2:54PM WRN skipping archive: exceeds max archive depth " +
      `max_archive_depth=2 path=${depthPath(deepRelative)}`;
    return Promise.resolve({ stdout: "", stderr: log });
  };

const scan = async (detector: ReturnType<typeof createOssDetector>, path: string) =>
  detector.scan({
    signal: new AbortController().signal,
    item: { path, text: "" },
  } as unknown as DetectorInput);

const foundIn = (result: DetectorResult) =>
  result.status === "skipped" ? [] : (result.findings ?? []);

const deepArchiveTest = (): void => {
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
};

const unmappableDepthTest = (): void => {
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
};

const execWithErrLine: OssExecFileFn = (_file, args, options) => {
  const reportIndex = args.indexOf("--report-path");
  writeFileSync(
    args[reportIndex + 1] ?? "",
    JSON.stringify([reportEntry(options.cwd, "plain.txt")]),
  );
  return Promise.resolve({
    stdout: "",
    stderr: "7:48AM ERR could not copy archive file path=repo/x.tar.gz!big.zip",
  });
};

const errLineTest = (): void => {
  it("marks only the file an ERR line names, not the rest of the run", async () => {
    const names = ["x.tar.gz", "other.zip", "plain.txt"];
    const workspace = makeWorkspace(names);
    const detector = createOssDetector({
      repoRoot: workspace.repoRoot,
      trackedPaths: new Set(names),
      tmpDir: workspace.tmpDir,
      tools: ["gitleaks"],
      exec: execWithErrLine,
    });

    const named = await scan(detector, "x.tar.gz");
    const other = await scan(detector, "other.zip");
    const plain = await scan(detector, "plain.txt");
    await detector.close();

    expect(named).toMatchObject({
      status: "error",
      code: "oss-gitleaks-incomplete",
    });
    expect(named.status === "skipped" ? [] : (named.diagnostics ?? [])).toEqual([
      expect.objectContaining({ code: "oss-gitleaks-incomplete" }),
    ]);
    expect(other).toMatchObject({ status: "ok" });
    expect(other).not.toHaveProperty("diagnostics");
    expect(plain).toMatchObject({ status: "ok" });
    expect(plain).not.toHaveProperty("diagnostics");
    expect(foundIn(plain)).toHaveLength(1);
  });
};

describe("oss detector archive depth", () => {
  deepArchiveTest();
  unmappableDepthTest();
  errLineTest();
});
