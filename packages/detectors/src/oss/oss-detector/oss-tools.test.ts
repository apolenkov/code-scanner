import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { DetectorInput, FileItem } from "@codescan/core";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { GitleaksBinaryDeps } from "../corp-toml/gitleaks-binary.js";
import type { OssExecFileFn } from "../gitleaks-tmp-sweep/gitleaks.adapter.js";
import { createOssDetector, OSS_DETECTOR_VERSION } from "./oss.detector.js";
import type { OssTool } from "./oss-tools.js";
import { resolveOssTools } from "./oss-tools.js";

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-tools-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const FAKE_GITLEAKS = "fake gitleaks binary bytes v1\n";

/** A PATH-searchable directory with an executable "gitleaks" file. */
const makeFakeBinDir = (bytes = FAKE_GITLEAKS): string => {
  const dir = makeTmp();
  const bin = join(dir, "gitleaks");
  writeFileSync(bin, bytes);
  chmodSync(bin, 0o755);
  return dir;
};

const sha256Of = (text: string): string => createHash("sha256").update(text).digest("hex");

const item = (path: string, text: string): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "0".repeat(64),
  sizeBytes: text.length,
  text,
});

const input = (fileItem: FileItem): DetectorInput => ({
  item: fileItem,
  signal: new AbortController().signal,
});

const execWithReport =
  (entries: readonly unknown[]): OssExecFileFn =>
  (_file, args) => {
    const index = args.indexOf("--report-path");
    const path = args[index + 1];
    if (path === undefined) throw new Error("no report path");
    writeFileSync(path, JSON.stringify(entries));
    return Promise.resolve({ stdout: "", stderr: "" });
  };

const DOMAIN_ENTRY = {
  RuleID: "corp-internal-domain",
  File: "repo/a.ts",
  StartLine: 2,
  EndLine: 2,
  Match: "api.northwind.example",
};

const baseOptions = () => {
  const trackedPaths = new Set(["a.ts"]);
  const repoRoot = makeTmp();
  trackedPaths.forEach((path) => {
    const absolutePath = join(repoRoot, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, "tracked fixture\n");
  });
  return {
    repoRoot,
    trackedPaths,
    workerCount: 0,
    tmpDir: makeTmp(),
  };
};

/** fs-dep spies over the real implementations — the resolver touches the
 * filesystem only through these seams, so call counts prove access. */
const spyDeps = (pathEnv: string): GitleaksBinaryDeps => ({
  pathEnv,
  stat: vi.fn((path: string) => statSync(path)),
  access: vi.fn(accessSync),
  realpath: vi.fn((path: string) => realpathSync(path)),
  readFile: vi.fn((path: string) => readFileSync(path)),
});

describe("resolveOssTools", () => {
  it("undefined means both tools", () => {
    const tools = resolveOssTools(undefined);
    expect(tools.has("gitleaks")).toBe(true);
    expect(tools.has("fio")).toBe(true);
  });

  it("an explicit subset is kept", () => {
    const tools = resolveOssTools(["fio"]);
    expect([...tools]).toEqual(["fio"]);
  });

  it("empty selection throws — a silent no-op detector is a defect", () => {
    expect(() => resolveOssTools([])).toThrow(/empty/);
  });

  it("an unknown tool name throws (config typo must not disable a stream)", () => {
    const bogus = ["nmap"] as unknown as readonly OssTool[];
    expect(() => resolveOssTools(bogus)).toThrow(/unknown tool/);
  });
});

describe("OSS detector cache version", () => {
  it("changes after tracked-only Gitleaks behavior is corrected", () => {
    expect(OSS_DETECTOR_VERSION).toBe("oss@0.5.1");
  });
});

const tools_selection_t1 = (): void => {
  it("fio-only never resolves, reads or spawns gitleaks", async () => {
    const deps = spyDeps(makeFakeBinDir());
    const exec = vi.fn(execWithReport([]));
    const detector = createOssDetector({
      ...baseOptions(),
      tools: ["fio"],
      binaryDeps: deps,
      exec,
    });
    const result = await detector.scan(input(item("a.ts", "Иван Смирнов")));
    await detector.close();
    expect(detector.version).toBe(OSS_DETECTOR_VERSION);
    // Path-only items have no decoded text — fio has nothing to inspect,
    // so the stream honestly reports them skipped instead of checked.
    expect(detector.scansSkipped).toBe(false);
    expect(detector.dependsOnPaths).toBe(false);
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings.map((finding) => finding.kind)).toEqual(["person-name"]);
    expect(deps.stat).not.toHaveBeenCalled();
    expect(deps.access).not.toHaveBeenCalled();
    expect(deps.realpath).not.toHaveBeenCalled();
    expect(deps.readFile).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });
};

const tools_selection_t2 = (): void => {
  it("gitleaks-only never creates the fio pool and emits no person-name", async () => {
    const binDir = makeFakeBinDir();
    const exec = vi.fn(execWithReport([DOMAIN_ENTRY]));
    const createPool = vi.fn();
    const detector = createOssDetector({
      ...baseOptions(),
      tools: ["gitleaks"],
      workerCount: 1,
      createPool,
      binaryDeps: { pathEnv: binDir },
      exec,
    });
    const result = await detector.scan(input(item("a.ts", "Иван Смирнов написал")));
    await detector.close();
    expect(detector.scansSkipped).toBe(true);
    expect(detector.dependsOnPaths).toBe(true);
    if (result.status !== "ok") throw new Error("expected ok");
    const kinds = result.findings.map((finding) => finding.kind);
    expect(kinds).toContain("internal-domain");
    expect(kinds).not.toContain("person-name");
    expect(createPool).not.toHaveBeenCalled();
  });
};

const tools_selection_t3 = (): void => {
  it("default (no tools) runs both engines", async () => {
    const exec = vi.fn(execWithReport([DOMAIN_ENTRY]));
    const detector = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: makeFakeBinDir() },
      exec,
    });
    const result = await detector.scan(input(item("a.ts", "Иван Смирнов")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    const kinds = result.findings.map((finding) => finding.kind);
    expect(kinds).toContain("internal-domain");
    expect(kinds).toContain("person-name");
    expect(detector.version).toBe(`${OSS_DETECTOR_VERSION}+gl:${sha256Of(FAKE_GITLEAKS)}`);
  });
};

const tools_selection_t4 = (): void => {
  it("an empty tools array throws at construction", () => {
    expect(() => createOssDetector({ ...baseOptions(), tools: [] })).toThrow(/empty/);
  });
};

describe("tools selection", () => {
  tools_selection_t1();
  tools_selection_t2();
  tools_selection_t3();
  tools_selection_t4();
});

const gitleaks_binary_identity_t_t1 = (): void => {
  it("encodes the binary sha256 as +gl:<hex>", async () => {
    const detector = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: makeFakeBinDir() },
      exec: execWithReport([]),
    });
    await detector.close();
    expect(detector.version).toBe(`${OSS_DETECTOR_VERSION}+gl:${sha256Of(FAKE_GITLEAKS)}`);
  });
};

const gitleaks_binary_identity_t_t2 = (): void => {
  it("same bytes under a different path give the same version", async () => {
    const dirA = makeFakeBinDir("identical");
    const dirB = makeFakeBinDir("identical");
    const a = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: dirA },
      exec: execWithReport([]),
    });
    const b = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: dirB },
      exec: execWithReport([]),
    });
    await a.close();
    await b.close();
    expect(a.version).toBe(b.version);
  });
};

const gitleaks_binary_identity_t_t3 = (): void => {
  it("different binary bytes give a different version", async () => {
    const a = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: makeFakeBinDir("bytes A") },
      exec: execWithReport([]),
    });
    const b = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: makeFakeBinDir("bytes B") },
      exec: execWithReport([]),
    });
    await a.close();
    await b.close();
    expect(a.version).not.toBe(b.version);
  });
};

const gitleaks_binary_identity_t_t4 = (): void => {
  it("a missing binary records +gl:missing and scans fail oss-gitleaks-spawn without a spawn", async () => {
    const exec = vi.fn();
    const detector = createOssDetector({
      ...baseOptions(),
      tools: ["gitleaks"],
      binaryDeps: { pathEnv: makeTmp() },
      exec,
    });
    expect(detector.version).toBe(`${OSS_DETECTOR_VERSION}+gl:missing`);
    const result = await detector.scan(input(item("a.ts", "x")));
    await detector.close();
    // Same surface as the historical ENOENT path — the code is on the
    // persisted-diagnostic allowlist, so no new code is needed in core.
    expect(result).toEqual({ status: "error", code: "oss-gitleaks-spawn" });
    // The binary is known-absent — a doomed exec is never attempted.
    expect(exec).not.toHaveBeenCalled();
  });
};

const gitleaks_binary_identity_t_t5 = (): void => {
  it("the scan spawns the resolved absolute path, not the bare name", async () => {
    const binDir = makeFakeBinDir();
    const exec = vi.fn(execWithReport([]));
    const detector = createOssDetector({
      ...baseOptions(),
      tools: ["gitleaks"],
      binaryDeps: { pathEnv: binDir },
      exec,
    });
    await detector.scan(input(item("a.ts", "x")));
    await detector.close();
    expect(exec).toHaveBeenCalledTimes(1);
    const file = exec.mock.calls[0]?.[0];
    expect(file).toBe(realpathSync(join(binDir, "gitleaks")));
    expect(file).not.toBe("gitleaks");
  });
};

const gitleaks_binary_identity_t_t6 = (): void => {
  it("the binary is resolved once — later scans reuse the pinned path", async () => {
    const binDir = makeFakeBinDir();
    const deps = spyDeps(binDir);
    const exec = vi.fn(execWithReport([]));
    const detector = createOssDetector({
      ...baseOptions(),
      tools: ["gitleaks"],
      binaryDeps: deps,
      exec,
    });
    await detector.scan(input(item("a.ts", "x")));
    await detector.scan(input(item("a.ts", "y")));
    await detector.close();
    // One stat probe on the chosen file, at construction; the memoized
    // repo run means a single exec for both scans.
    expect(deps.stat).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[1]).toBeUndefined();
  });
};

const gitleaks_binary_identity_t_t7 = (): void => {
  it("findings carry the gl-tagged version as detectorVersion", async () => {
    const binDir = makeFakeBinDir();
    const detector = createOssDetector({
      ...baseOptions(),
      binaryDeps: { pathEnv: binDir },
      exec: execWithReport([DOMAIN_ENTRY]),
    });
    const result = await detector.scan(input(item("a.ts", "x")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    const expected = `${OSS_DETECTOR_VERSION}+gl:${sha256Of(FAKE_GITLEAKS)}`;
    expect(result.findings.length).toBeGreaterThan(0);
    result.findings.forEach((finding) => {
      expect(finding.detectorVersion).toBe(expected);
    });
  });
};

const gitleaks_binary_identity_t_t8 = (): void => {
  it("gitleaks-only still covers path-only items (repo-side engine)", async () => {
    const detector = createOssDetector({
      ...baseOptions(),
      tools: ["gitleaks"],
      binaryDeps: { pathEnv: makeFakeBinDir() },
      exec: execWithReport([DOMAIN_ENTRY]),
    });
    const result = await detector.scan(input(item("a.ts", "")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings.map((finding) => finding.kind)).toEqual(["internal-domain"]);
  });
};

describe("gitleaks binary identity → detector.version", () => {
  gitleaks_binary_identity_t_t1();
  gitleaks_binary_identity_t_t2();
  gitleaks_binary_identity_t_t3();
  gitleaks_binary_identity_t_t4();
  gitleaks_binary_identity_t_t5();
  gitleaks_binary_identity_t_t6();
  gitleaks_binary_identity_t_t7();
  gitleaks_binary_identity_t_t8();
});
