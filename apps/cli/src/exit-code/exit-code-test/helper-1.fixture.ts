import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type {
  FileVerdict,
  Finding,
  KeyDigest,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import { expect, it } from "vitest";

import { main } from "../../main.js";
import { exitCodeFor } from "../../retry-attempts/scan-baseline.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import type { Io } from "../io.js";

export const REAL_SCAN_TIMEOUT_MS = 30_000;

export const config = (overrides: Partial<ResolvedScanConfig> = {}): ResolvedScanConfig => ({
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

export const finding = {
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

export const errorFile = (code: FileErrorCode = "file-read-failed"): FileVerdict => ({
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

export const coverageWith = (skipped: Readonly<Record<string, number>>): ScanOutcome["coverage"] =>
  Object.fromEntries(
    Object.entries(skipped).map(([id, count]) => [id, { checked: 0, skipped: count, errors: 0 }]),
  ) as ScanOutcome["coverage"];

export const coverageOf = (skipped = 0): ScanOutcome["coverage"] => coverageWith({ oss: skipped });

export const outcome = (
  findings: readonly Finding[],
  files: readonly FileVerdict[],
  coverage: ScanOutcome["coverage"] = coverageOf(),
): Pick<ScanOutcome, "findings" | "status" | "files" | "coverage"> => ({
  findings,
  files,
  status: "completed",
  coverage,
});

export interface TestIo extends Io {
  readonly stdout: MutableArray<string>;
  readonly stderr: MutableArray<string>;
}

export const ioOf = (): TestIo => {
  const stdout = createMutableArray<string>();
  const stderr = createMutableArray<string>();
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env: {},
    isTty: false,
    stdout,
    stderr,
  };
};

export const digest: KeyDigest = (message) => createHash("sha256").update(message).digest("hex");

export const roots = createMutableArray<string>();

const git = (cwd: string, args: readonly string[]): void => {
  execFileSync("/usr/bin/git", args, {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

export interface CliRun {
  readonly code: number;
  readonly stderr: string;
}

export const makeRepo = async (
  files: Readonly<Record<string, string>>,
): Promise<{ readonly root: string; readonly repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "cli-exit-code-"));
  roots.push(root);
  const repo = join(root, "repo");
  await forEachSequential(Object.entries(files), async ([rel, contents]) => {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, contents, "utf8");
  });
  git(repo, ["init", "-q"]);
  git(repo, ["add", "."]);
  return { root, repo };
};

export function splitStep0001(): void {
  it("uses the singular noun for one file and warns without errors not at all", async () => {
    const one = ioOf();
    await exitCodeFor(config(), outcome([], [errorFile("oss-fio-timeout")]), {
      baseline: undefined,
      suppressed: 0,
      io: one,
    });
    expect(one.stderr).toEqual(["warning: 1 file could not be checked (oss-fio-timeout: 1)\n"]);

    const none = ioOf();
    await exitCodeFor(config(), outcome([], [skippedFile()]), {
      baseline: undefined,
      suppressed: 0,
      io: none,
    });
    expect(none.stderr).toEqual([]);
  });
}

function splitStep0002(code: number, io: TestIo): CliRun {
  return { code, stderr: io.stderr.join("") };
}

export function splitStep0003(): void {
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
      const code = await main(["scan", repo, "--config", missing, "--out", join(root, "report")], {
        ...io,
        env: {
          PATH: process.env.PATH,
          CODESCAN_HISTORY_PATH: join(root, "history.db"),
        },
      });
      expect(code).toBe(2);
      expect(io.stderr.join("")).toContain(`config error: config file not found: ${missing}`);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

export function splitStep0005(code: number, io: TestIo): CliRun {
  return splitStep0002(code, io);
}

type SplitArray0001Type = readonly string[];

interface SplitArray0001Context {
  readonly repo: string;
  readonly configPath: string;
  readonly root: string;
  readonly extraArgs: readonly string[];
}

export function splitArray0001(splitContext: SplitArray0001Context): SplitArray0001Type {
  const { repo, configPath, root, extraArgs } = splitContext;
  return [
    "scan",
    repo,
    "--streams",
    "oss",
    "--config",
    configPath,
    "--out",
    join(root, "report"),
    ...extraArgs,
  ];
}

export type SplitType0001 =
  | {
      readonly findings: false;
      readonly noFail: false;
      readonly allow: false;
      readonly skipped: 2;
      readonly code: 3;
    }
  | {
      readonly findings: false;
      readonly noFail: true;
      readonly allow: false;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: false;
      readonly noFail: false;
      readonly allow: true;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: true;
      readonly noFail: false;
      readonly allow: false;
      readonly skipped: 1;
      readonly code: 1;
    }
  | {
      readonly findings: true;
      readonly noFail: true;
      readonly allow: true;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: true;
      readonly noFail: true;
      readonly allow: false;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: false;
      readonly noFail: false;
      readonly allow: false;
      readonly skipped: 0;
      readonly code: 0;
    };

export type SplitType0002 = readonly [
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 0;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 3;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 3;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 3;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
];

export type SplitType0003 =
  | {
      readonly findings: false;
      readonly noFail: false;
      readonly allow: false;
      readonly skipped: 2;
      readonly code: 3;
    }
  | {
      readonly findings: false;
      readonly noFail: true;
      readonly allow: false;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: false;
      readonly noFail: false;
      readonly allow: true;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: true;
      readonly noFail: false;
      readonly allow: false;
      readonly skipped: 1;
      readonly code: 1;
    }
  | {
      readonly findings: true;
      readonly noFail: true;
      readonly allow: true;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: true;
      readonly noFail: true;
      readonly allow: false;
      readonly skipped: 1;
      readonly code: 3;
    }
  | {
      readonly findings: false;
      readonly noFail: false;
      readonly allow: false;
      readonly skipped: 0;
      readonly code: 0;
    };

export type SplitType0004 = readonly [
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 0;
  },
  {
    readonly findings: true;
    readonly errors: false;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 3;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 3;
  },
  {
    readonly findings: false;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: false;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: false;
    readonly allow: true;
    readonly code: 1;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: false;
    readonly code: 3;
  },
  {
    readonly findings: true;
    readonly errors: true;
    readonly noFail: true;
    readonly allow: true;
    readonly code: 0;
  },
];
