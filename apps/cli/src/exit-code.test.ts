// Exit-code selection (spec cli-contract "commands and exit codes"): the
// findings/file-error table, the check-error warning, and real CLI runs for
// each completed-run code.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type {
  FileVerdict,
  Finding,
  KeyDigest,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Io } from "./io.js";
import { main } from "./main.js";
import { exitCodeFor } from "./scan-baseline.js";

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

const REAL_SCAN_TIMEOUT_MS = 30_000;

const config = (
  overrides: Partial<ResolvedScanConfig> = {},
): ResolvedScanConfig => ({
  streams: ["oss"],
  maxFileBytes: 1024 * 1024,
  concurrency: { agw: 1, pi: 1, oss: 1, files: 1 },
  cacheEnabled: false,
  cacheDir: ".code-scanner-cache",
  reveal: false,
  noFail: false,
  allowCheckErrors: false,
  failOnSkip: false,
  piBatch: false,
  customDetectors: [],
  ...overrides,
});

const finding = {
  id: "finding-1",
  kind: "credential-secret",
  paths: ["a.txt"],
  detectors: ["oss"],
  severity: "high",
  excerpt: "masked",
  span: { startLine: 1, endLine: 1 },
  confidence: "high",
  detectorVersion: "oss@test",
} as unknown as Finding;

type FileErrorCode = Extract<FileVerdict, { verdict: "error" }>["code"];

const errorFile = (code: FileErrorCode = "file-read-failed"): FileVerdict => ({
  path: "a.txt",
  verdict: "error",
  code,
  findingIds: [],
});

const skippedFile = (): FileVerdict => ({
  path: "b.txt",
  verdict: "skipped",
  reason: "symlink",
  findingIds: [],
});

const coverageWith = (
  skipped: Readonly<Record<string, number>>,
): ScanOutcome["coverage"] =>
  Object.fromEntries(
    Object.entries(skipped).map(([id, count]) => [
      id,
      { checked: 0, skipped: count, errors: 0 },
    ]),
  ) as ScanOutcome["coverage"];

const coverageOf = (skipped = 0): ScanOutcome["coverage"] =>
  coverageWith({ oss: skipped });

const outcome = (
  findings: readonly Finding[],
  files: readonly FileVerdict[],
  coverage: ScanOutcome["coverage"] = coverageOf(),
): Pick<ScanOutcome, "findings" | "status" | "files" | "coverage"> => ({
  findings,
  files,
  status: "completed",
  coverage,
});

interface TestIo extends Io {
  readonly stdout: string[];
  readonly stderr: string[];
}

const ioOf = (): TestIo => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env: {},
    isTty: false,
    stdout,
    stderr,
  };
};

const digest: KeyDigest = (message) =>
  createHash("sha256").update(message).digest("hex");

const roots: string[] = [];

afterEach(async () => {
  for (const dir of roots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("exitCodeFor: findings x check errors x flags", () => {
  const rows = [
    { findings: false, errors: false, noFail: false, allow: false, code: 0 },
    { findings: false, errors: false, noFail: false, allow: true, code: 0 },
    { findings: false, errors: false, noFail: true, allow: false, code: 0 },
    { findings: false, errors: false, noFail: true, allow: true, code: 0 },
    { findings: true, errors: false, noFail: false, allow: false, code: 1 },
    { findings: true, errors: false, noFail: false, allow: true, code: 1 },
    { findings: true, errors: false, noFail: true, allow: false, code: 0 },
    { findings: true, errors: false, noFail: true, allow: true, code: 0 },
    { findings: false, errors: true, noFail: false, allow: false, code: 3 },
    { findings: false, errors: true, noFail: false, allow: true, code: 0 },
    { findings: false, errors: true, noFail: true, allow: false, code: 3 },
    { findings: false, errors: true, noFail: true, allow: true, code: 0 },
    { findings: true, errors: true, noFail: false, allow: false, code: 1 },
    { findings: true, errors: true, noFail: false, allow: true, code: 1 },
    { findings: true, errors: true, noFail: true, allow: false, code: 3 },
    { findings: true, errors: true, noFail: true, allow: true, code: 0 },
  ] as const;

  it.each(rows)(
    "findings=$findings errors=$errors no-fail=$noFail allow=$allow → $code",
    async (row) => {
      const code = await exitCodeFor(
        config({ noFail: row.noFail, allowCheckErrors: row.allow }),
        outcome(row.findings ? [finding] : [], row.errors ? [errorFile()] : []),
        undefined,
        0,
        ioOf(),
      );
      expect(code).toBe(row.code);
    },
  );

  const skipRows = [
    { findings: false, noFail: false, allow: false, skipped: 2, code: 3 },
    { findings: false, noFail: true, allow: false, skipped: 1, code: 3 },
    { findings: false, noFail: false, allow: true, skipped: 1, code: 3 },
    { findings: true, noFail: false, allow: false, skipped: 1, code: 1 },
    { findings: true, noFail: true, allow: true, skipped: 1, code: 3 },
    { findings: true, noFail: true, allow: false, skipped: 1, code: 3 },
    { findings: false, noFail: false, allow: false, skipped: 0, code: 0 },
  ] as const;

  it.each(skipRows)(
    "fail-on-skip findings=$findings no-fail=$noFail allow=$allow skipped=$skipped → $code",
    async (row) => {
      const io = ioOf();
      const code = await exitCodeFor(
        config({
          failOnSkip: true,
          noFail: row.noFail,
          allowCheckErrors: row.allow,
        }),
        outcome(row.findings ? [finding] : [], [], coverageOf(row.skipped)),
        undefined,
        0,
        io,
      );
      expect(code).toBe(row.code);
      expect(io.stderr).toEqual(
        row.skipped === 0
          ? []
          : [`warning: files were skipped (oss: ${row.skipped})\n`],
      );
    },
  );

  it("names the skip count of every stream", async () => {
    const io = ioOf();
    const code = await exitCodeFor(
      config({ failOnSkip: true }),
      outcome([], [], coverageWith({ oss: 1, pi: 2 })),
      undefined,
      0,
      io,
    );
    expect(code).toBe(3);
    expect(io.stderr).toEqual([
      "warning: files were skipped (oss: 1, pi: 2)\n",
    ]);
  });

  it("keeps an existing check-error 3 under fail-on-skip", async () => {
    const io = ioOf();
    const code = await exitCodeFor(
      config({ failOnSkip: true }),
      outcome([], [errorFile()], coverageOf(1)),
      undefined,
      0,
      io,
    );
    expect(code).toBe(3);
    expect(io.stderr).toEqual([
      "warning: 1 file could not be checked (file-read-failed: 1)\n",
      "warning: files were skipped (oss: 1)\n",
    ]);
  });

  it.each(["stopped-manual", "stopped-deadline"] as const)(
    "never exits 0 for a %s run, whatever the flags",
    async (status) => {
      const code = await exitCodeFor(
        config({ noFail: true, allowCheckErrors: true }),
        { ...outcome([], []), status },
        undefined,
        0,
        ioOf(),
      );
      expect(code).toBe(3);
    },
  );

  it("takes the error code when every finding is baselined", async () => {
    const code = await exitCodeFor(
      config(),
      outcome([finding], [errorFile()]),
      undefined,
      1,
      ioOf(),
    );
    expect(code).toBe(3);
  });

  it("lets a failed baseline write win over the check-error code", async () => {
    const root = await mkdtemp(join(tmpdir(), "exit-code-baseline-"));
    roots.push(root);
    const io = ioOf();
    const code = await exitCodeFor(
      config(),
      outcome([finding], [errorFile()]),
      { digest, writePath: join(root, "missing", "baseline.json") },
      0,
      io,
    );
    expect(code).toBe(2);
    expect(io.stderr[0]).toContain("warning: 1 file could not be checked");
  });

  it("writes one warning line with error codes sorted alphabetically", async () => {
    const io = ioOf();
    await exitCodeFor(
      config({ allowCheckErrors: true }),
      outcome(
        [],
        [errorFile("oss-fio-timeout"), errorFile("file-read-failed")],
      ),
      undefined,
      0,
      io,
    );
    expect(io.stderr).toEqual([
      "warning: 2 files could not be checked (file-read-failed: 1, oss-fio-timeout: 1)\n",
    ]);
  });

  it("uses the singular noun for one file and warns without errors not at all", async () => {
    const one = ioOf();
    await exitCodeFor(
      config(),
      outcome([], [errorFile("oss-fio-timeout")]),
      undefined,
      0,
      one,
    );
    expect(one.stderr).toEqual([
      "warning: 1 file could not be checked (oss-fio-timeout: 1)\n",
    ]);

    const none = ioOf();
    await exitCodeFor(
      config(),
      outcome([], [skippedFile()]),
      undefined,
      0,
      none,
    );
    expect(none.stderr).toEqual([]);
  });
});

const git = (cwd: string, args: readonly string[]): void => {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- test fixture setup: git resolves via PATH like in production
  execFileSync("git", args, {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

interface CliRun {
  readonly code: number;
  readonly stderr: string;
}

const makeRepo = async (
  files: Readonly<Record<string, string>>,
): Promise<{ readonly root: string; readonly repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "cli-exit-code-"));
  roots.push(root);
  const repo = join(root, "repo");
  for (const [rel, contents] of Object.entries(files)) {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, contents, "utf8");
  }
  git(repo, ["init", "-q"]);
  git(repo, ["add", "."]);
  return { root, repo };
};

const runScan = async (
  files: Readonly<Record<string, string>>,
  configValue: Readonly<Record<string, unknown>>,
  extraArgs: readonly string[] = [],
): Promise<CliRun> => {
  const { root, repo } = await makeRepo(files);
  const configPath = join(root, "config.json");
  await writeFile(configPath, JSON.stringify(configValue), "utf8");
  const io = ioOf();
  const code = await main(
    [
      "scan",
      repo,
      "--streams",
      "oss",
      "--config",
      configPath,
      "--out",
      join(root, "report"),
      ...extraArgs,
    ],
    {
      ...io,
      env: {
        PATH: process.env.PATH,
        CODESCAN_HISTORY_PATH: join(root, "history.db"),
      },
    },
  );
  return { code, stderr: io.stderr.join("") };
};

describe("main: scan check-error exit codes", () => {
  const personOnly = {
    "config.ts": "// Иванов Иван Иванович\nexport const a = 1;\n",
  } as const;
  const timeoutConfig = { schemaVersion: 1, fioTaskTimeoutMs: 1 } as const;

  it(
    "exits 0 for a clean run",
    async () => {
      const run = await runScan(
        { "clean.ts": "export const a = 1;\n" },
        { schemaVersion: 1 },
      );
      expect(run.code).toBe(0);
      expect(run.stderr).not.toContain("could not be checked");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 3 with --fail-on-skip for a binary file and 0 without it",
    async () => {
      const files = {
        "clean.ts": "export const a = 1;\n",
        "blob.bin": "\u0000binary\u0000",
      } as const;
      const without = await runScan(files, { schemaVersion: 1 });
      expect(without.code).toBe(0);
      expect(without.stderr).not.toContain("skipped");

      const withFlag = await runScan(files, { schemaVersion: 1 }, [
        "--fail-on-skip",
      ]);
      expect(withFlag.code).toBe(3);
      expect(withFlag.stderr).toContain("warning: files were skipped (oss: 1)");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 3 for a check error without findings and names no path",
    async () => {
      const run = await runScan(personOnly, timeoutConfig);
      expect(run.code).toBe(3);
      const warning = run.stderr
        .split("\n")
        .find((line) => line.includes("could not be checked"));
      expect(warning).toBe(
        "warning: 1 file could not be checked (oss-fio-timeout: 1)",
      );
      expect(warning).not.toContain("config.ts");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "keeps exit 3 under --no-fail",
    async () => {
      const run = await runScan(personOnly, timeoutConfig, ["--no-fail"]);
      expect(run.code).toBe(3);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 0 under --allow-check-errors",
    async () => {
      const run = await runScan(personOnly, timeoutConfig, [
        "--allow-check-errors",
      ]);
      expect(run.code).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 2 when the named --config file is missing",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "cli-exit-config-"));
      roots.push(root);
      const repo = join(root, "repo");
      await mkdir(repo, { recursive: true });
      git(repo, ["init", "-q"]);
      const missing = join(root, "missing.json");
      const io = ioOf();
      const code = await main(
        ["scan", repo, "--config", missing, "--out", join(root, "report")],
        {
          ...io,
          env: {
            PATH: process.env.PATH,
            CODESCAN_HISTORY_PATH: join(root, "history.db"),
          },
        },
      );
      expect(code).toBe(2);
      expect(io.stderr.join("")).toContain(
        `config error: config file not found: ${missing}`,
      );
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});
