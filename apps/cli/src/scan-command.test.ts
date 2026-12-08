// Scan-command integration (spec catalog-report report-dir boundary):
// an explicit --out inside the scanned repository is rejected before it
// can be created; a same-prefix sibling remains outside.
// Runs the real composition end to end on a temp git repo: an empty
// `streams` config keeps the run offline (preflight checks only git,
// zero detectors are built). The viewer bundle is a build artifact, so
// loadHtmlTemplate is stubbed — the writer only needs the JSON marker.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { FileVerdict } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ScanArgs } from "./args.js";
import { stopState } from "./exit-codes.js";
import type { Io } from "./io.js";
import { readFullScanMark, writeFullScanMark } from "./pi/full-scan-mark.js";
import { TEST_PI_PROVIDER } from "./pi/provider.fixture.js";
import { runScanCommand } from "./scan-command.js";

/** Real scans: seconds on a loaded CI container, not the default 5 s. */
const REAL_SCAN_TIMEOUT_MS = 30_000;

const historyPath = vi.hoisted(() => ({ value: "" }));
const preflightGate = vi.hoisted(() => ({
  wait: undefined as (() => Promise<void>) | undefined,
  bypass: false,
}));
const historyControls = vi.hoisted(() => ({
  failAt: undefined as string | undefined,
  events: [] as string[],
  closedScopes: [] as string[],
  writesAfterClose: [] as string[],
  failCloseScope: undefined as string | undefined,
}));
const detectorControls = vi.hoisted(() => ({
  calls: [] as string[],
  stopAtPath: undefined as string | undefined,
  /** Path whose scan fails with oss-fio-timeout, before any stop signal. */
  errorAtPath: undefined as string | undefined,
  /** Signals the detector delivers, in order, when it reaches stopAtPath. */
  signals: ["SIGINT"] as ("SIGINT" | "SIGTERM" | "SIGHUP")[],
  emergencyCleanups: [] as string[],
}));
const reportPathRace = vi.hoisted(() => ({
  ancestor: undefined as string | undefined,
  target: undefined as string | undefined,
}));

vi.mock("@codescan/history", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codescan/history")>();
  return {
    ...actual,
    defaultHistoryPath: () => historyPath.value,
    openHistory: (path: string) => {
      const store = actual.openHistory(path);
      const scope = path === historyPath.value ? "central" : "report";
      const beforeWrite = (method: string): void => {
        const event = `${scope}.${method}`;
        historyControls.events.push(event);
        if (historyControls.closedScopes.includes(scope)) {
          historyControls.writesAfterClose.push(event);
        }
        if (historyControls.failAt === event) {
          throw new Error(`injected ${event}`);
        }
      };
      return {
        ...store,
        updateProgress: (...args: Parameters<typeof store.updateProgress>) => {
          beforeWrite("updateProgress");
          return store.updateProgress(...args);
        },
        recordGroup: (...args: Parameters<typeof store.recordGroup>) => {
          beforeWrite("recordGroup");
          store.recordGroup(...args);
        },
        recordManifest: (...args: Parameters<typeof store.recordManifest>) => {
          beforeWrite("recordManifest");
          store.recordManifest(...args);
        },
        recordManifestHashes: (
          ...args: Parameters<typeof store.recordManifestHashes>
        ) => {
          beforeWrite("recordManifestHashes");
          store.recordManifestHashes(...args);
        },
        recordReadVerdicts: (
          ...args: Parameters<typeof store.recordReadVerdicts>
        ) => {
          beforeWrite("recordReadVerdicts");
          store.recordReadVerdicts(...args);
        },
        finishScan: (...args: Parameters<typeof store.finishScan>) => {
          beforeWrite("finishScan");
          return store.finishScan(...args);
        },
        close: () => {
          historyControls.events.push(`${scope}.close`);
          historyControls.closedScopes.push(scope);
          store.close();
          if (historyControls.failCloseScope === scope) {
            throw new Error(`injected ${scope}.close`);
          }
        },
      };
    },
  };
});

vi.mock("@codescan/detectors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codescan/detectors")>();
  return {
    ...actual,
    removeLiveTempDirsSync: () => {
      detectorControls.emergencyCleanups.push("cleanup");
    },
    probeEndpointPin: () =>
      Promise.resolve({
        ok: true as const,
        modelRevision: "fixture-revision",
        routeFingerprint: "fixture-route",
      }),
    createOssDetector: () => ({
      id: "oss",
      version: "oss@fixture",
      close: () => Promise.resolve(),
      scan: ({ item }: { readonly item: { readonly path: string } }) => {
        detectorControls.calls.push(item.path);
        if (detectorControls.stopAtPath === item.path) {
          for (const signal of detectorControls.signals) process.emit(signal);
        }
        if (detectorControls.errorAtPath === item.path) {
          return Promise.resolve({
            status: "error" as const,
            code: "oss-fio-timeout",
          });
        }
        return Promise.resolve({
          status: "ok" as const,
          findings:
            item.path === "src/a.ts"
              ? [
                  {
                    kind: "person-name" as const,
                    excerpt: "{{PERSON:1}}",
                    span: { startLine: 1, endLine: 1 },
                    confidence: "high" as const,
                    detectorVersion: "oss@fixture",
                  },
                ]
              : [],
        });
      },
    }),
    // Full-mode Pi without a child process: every eligible file checks
    // clean, so the report bridge sees real per-path Pi states.
    createPiDetector: () => ({
      id: "pi",
      version: "pi@fixture",
      scan: ({ item }: { readonly item: { readonly path: string } }) => {
        detectorControls.calls.push(item.path);
        if (detectorControls.stopAtPath === item.path) {
          for (const signal of detectorControls.signals) process.emit(signal);
        }
        return Promise.resolve({ status: "ok" as const, findings: [] });
      },
    }),
  };
});

vi.mock("./preflight.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./preflight.js")>();
  return {
    ...actual,
    runPreflight: async (...args: Parameters<typeof actual.runPreflight>) => {
      await preflightGate.wait?.();
      if (preflightGate.bypass) {
        return { issues: [], notes: [], hints: [] };
      }
      return actual.runPreflight(...args);
    },
  };
});

vi.mock("./report-paths.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./report-paths.js")>();
  const { symlink: createSymlink } = await import("node:fs/promises");
  return {
    ...actual,
    canonicalizeReportPath: async (path: string) => {
      const canonicalPath = await actual.canonicalizeReportPath(path);
      if (
        reportPathRace.ancestor !== undefined &&
        reportPathRace.target !== undefined
      ) {
        await createSymlink(
          reportPathRace.target,
          reportPathRace.ancestor,
          "dir",
        );
        reportPathRace.ancestor = undefined;
        reportPathRace.target = undefined;
      }
      return canonicalPath;
    },
  };
});

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

const REPO_FILES: Readonly<Record<string, string>> = {
  "src/a.ts": "export const a = 1;\n",
  // A stale report left tracked inside the repo — the regression case.
  "report/old.html": "<!doctype html><html>stale report</html>\n",
  // Same "report" prefix, different directory — must NOT be excluded.
  "report2/keep.txt": "sibling of the report dir\n",
};

const roots: string[] = [];

afterEach(async () => {
  preflightGate.bypass = false;
  historyControls.failAt = undefined;
  historyControls.failCloseScope = undefined;
  historyControls.events.splice(0);
  historyControls.closedScopes.splice(0);
  historyControls.writesAfterClose.splice(0);
  detectorControls.calls.splice(0);
  detectorControls.stopAtPath = undefined;
  detectorControls.errorAtPath = undefined;
  detectorControls.signals = ["SIGINT"];
  detectorControls.emergencyCleanups.splice(0);
  vi.restoreAllMocks();
  reportPathRace.ancestor = undefined;
  reportPathRace.target = undefined;
  for (const dir of roots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const git = (cwd: string, args: readonly string[]): void => {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- test fixture setup: git resolves via PATH like in production
  execFileSync("git", ["-c", "init.defaultBranch=main", ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

/** Temp repo with the three tracked files + an offline config. */
const makeRepo = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  for (const [rel, content] of Object.entries(REPO_FILES)) {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }
  // Untracked config: `streams: []` — no detector/env/network preflight.
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ streams: [] }),
    "utf8",
  );
  git(repo, ["init", "-q"]);
  git(repo, ["add", ...Object.keys(REPO_FILES)]);
  return { root, repo };
};

/** Temp git repo with a valid index but no tracked files. */
const makeEmptyRepo = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-scan-empty-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ streams: [] }),
    "utf8",
  );
  git(repo, ["init", "-q"]);
  return { root, repo };
};

const ioOf = (
  env: Readonly<Record<string, string | undefined>> = {},
): Io & { stdout: string[]; stderr: string[] } => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env: { PATH: process.env.PATH, ...env },
    isTty: false,
    stdout,
    stderr,
  };
};

const scanArgs = (repo: string, out: string): ScanArgs => ({
  command: "scan",
  target: repo,
  // `streams: []` is a flag — repo-local config is untrusted and can no
  // longer pin stream selection.
  flags: { out, noCache: true, streams: [] },
});

/** The trusted `pi` section: provider, key variable and model (synthetic). */
const PI_SECTION = { ...TEST_PI_PROVIDER };

const setHistoryPath = (repo: string): void => {
  historyPath.value = join(
    dirname(repo),
    ".home",
    ".code-scanner",
    "history.db",
  );
};

/** Repo-relative paths the run actually discovered (findings.json). */
const scannedPaths = async (outDir: string): Promise<readonly string[]> => {
  const doc = JSON.parse(
    await readFile(join(outDir, "findings.json"), "utf8"),
  ) as { files: readonly { path: string }[] };
  return doc.files.map((file) => file.path);
};

describe("runScanCommand: successful full-scan mark", () => {
  it.each([
    { stopped: true, status: "stopped-manual" },
    { stopped: false, status: "completed" },
  ])(
    "records only a completed endpoint-pinned full scan ($status)",
    async ({ stopped, status }) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      const dataDir = dirname(historyPath.value);
      const oldMark = 1_600_000_000_000;
      await writeFullScanMark(dataDir, oldMark);
      const configPath = join(root, "trusted.json");
      await writeFile(
        configPath,
        JSON.stringify({
          pi: { ...PI_SECTION, pinFromEndpoint: true },
        }),
      );
      preflightGate.bypass = true;
      detectorControls.stopAtPath = stopped ? "report/old.html" : undefined;
      const args = scanArgs(repo, join(root, "out"));
      await runScanCommand(
        {
          ...args,
          configPath,
          flags: { ...args.flags, streams: ["pi"], piBatch: false },
        },
        ioOf(),
      );
      const store = openHistory(historyPath.value);
      try {
        expect(store.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(
          status,
        );
      } finally {
        store.close();
      }
      const mark = await readFullScanMark(dataDir);
      if (stopped) expect(mark).toBe(oldMark);
      else expect(mark).toBeGreaterThan(oldMark);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: stop signals", () => {
  const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const EXIT_OF = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
  const runStopped = async (
    signals: ("SIGINT" | "SIGTERM" | "SIGHUP")[],
  ): Promise<number> => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    preflightGate.bypass = true;
    detectorControls.stopAtPath = "report/old.html";
    detectorControls.signals = signals;
    const args = scanArgs(repo, join(root, "out"));
    return runScanCommand(
      { ...args, flags: { ...args.flags, streams: ["oss"], concurrency: 1 } },
      ioOf(),
    );
  };
  const lastStatus = (): string | undefined => {
    const store = openHistory(historyPath.value);
    try {
      return store.listScans({ limit: 1, offset: 0 })[0]?.status;
    } finally {
      store.close();
    }
  };

  it(
    "a stop signal wins over the check-error code 3",
    async () => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      preflightGate.bypass = true;
      detectorControls.errorAtPath = "report/old.html";
      detectorControls.stopAtPath = "report2/keep.txt";
      detectorControls.signals = ["SIGTERM"];
      const io = ioOf();
      const args = scanArgs(repo, join(root, "out"));

      const code = await runScanCommand(
        {
          ...args,
          flags: { ...args.flags, streams: ["oss"], concurrency: 1 },
        },
        io,
      );

      expect(code).toBe(143);
      expect(io.stderr.join("")).toContain(
        "warning: 1 file could not be checked (oss-fio-timeout: 1)",
      );
      stopState.requested = false;
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it.each(SIGNALS)(
    "%s aborts the scan once, runs no emergency exit and unhooks the listeners",
    async (signal) => {
      const exit = vi.spyOn(process, "exit").mockImplementation(() => {
        throw new Error("unexpected process.exit");
      });
      const before = SIGNALS.map((name) => process.listenerCount(name));

      const code = await runStopped([signal]);

      expect(code).toBe(EXIT_OF[signal]);
      expect(stopState.requested).toBe(true);
      stopState.requested = false;
      expect(lastStatus()).toBe("stopped-manual");
      expect(exit).not.toHaveBeenCalled();
      expect(detectorControls.emergencyCleanups).toEqual([]);
      expect(SIGNALS.map((name) => process.listenerCount(name))).toEqual(
        before,
      );
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it.each([
    { first: "SIGINT", second: "SIGINT" },
    { first: "SIGINT", second: "SIGTERM" },
    { first: "SIGTERM", second: "SIGINT" },
    { first: "SIGTERM", second: "SIGTERM" },
    { first: "SIGHUP", second: "SIGHUP" },
    { first: "SIGINT", second: "SIGHUP" },
  ] as const)(
    "a second signal ($first, then $second) sweeps temp dirs and exits 130",
    async ({ first, second }) => {
      const exit = vi
        .spyOn(process, "exit")
        .mockImplementation((() => undefined) as typeof process.exit);
      const before = SIGNALS.map((name) => process.listenerCount(name));

      await runStopped([first, second]);

      expect(exit).toHaveBeenCalledExactlyOnceWith(130);
      expect(detectorControls.emergencyCleanups).toEqual(["cleanup"]);
      expect(SIGNALS.map((name) => process.listenerCount(name))).toEqual(
        before,
      );
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: report-dir boundary", () => {
  it("rejects an existing --out dir inside the repo", async () => {
    const { repo } = await makeRepo();
    setHistoryPath(repo);
    const outDir = join(repo, "report");
    await expect(
      runScanCommand(scanArgs(repo, outDir), ioOf()),
    ).rejects.toThrow("report directory must be outside the scan target");
    await expect(access(join(outDir, "findings.json"))).rejects.toThrow();
  });

  it("rejects a nested non-existing --out before creating any parent", async () => {
    const { repo } = await makeRepo();
    setHistoryPath(repo);
    const parent = join(repo, "reports");
    const outDir = join(parent, "2026", "run");

    await expect(
      runScanCommand(scanArgs(repo, outDir), ioOf()),
    ).rejects.toThrow("report directory must be outside the scan target");
    await expect(access(parent)).rejects.toThrow();
  });

  it("rejects the scan target itself as the report directory", async () => {
    const { repo } = await makeRepo();
    setHistoryPath(repo);

    await expect(runScanCommand(scanArgs(repo, repo), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(join(repo, "findings.json"))).rejects.toThrow();
  });

  it("rejects an --out dir that is an ancestor of the scan target", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);

    // An ancestor report dir makes every tracked file sit inside --out, so
    // the file filter would drop the whole set and the scan would report a
    // clean zero-file run.
    await expect(runScanCommand(scanArgs(repo, root), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
  });

  // Real composition + git: seconds on a loaded CI container, not ms.
  it(
    "scans every tracked file when --out is a same-prefix sibling",
    async () => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      const outDir = join(root, "repo2");
      const code = await runScanCommand(scanArgs(repo, outDir), ioOf());
      expect(code).toBe(0);
      expect([...(await scannedPaths(outDir))].sort()).toEqual([
        "report/old.html",
        "report2/keep.txt",
        "src/a.ts",
      ]);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("rejects in-target output when the scan target is a symlink alias", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const alias = join(root, "repo-alias");
    await symlink(repo, alias, "dir");
    const outDir = join(repo, "new-report", "nested");

    await expect(
      runScanCommand(scanArgs(alias, outDir), ioOf()),
    ).rejects.toThrow("report directory must be outside the scan target");
    await expect(access(join(repo, "new-report"))).rejects.toThrow();
  });

  it("rejects output below an existing symlink ancestor inside the target", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const targetParent = join(repo, "reports");
    await mkdir(targetParent);
    const alias = join(root, "report-alias");
    await symlink(targetParent, alias, "dir");
    const outDir = join(alias, "nested");

    await expect(
      runScanCommand(scanArgs(repo, outDir), ioOf()),
    ).rejects.toThrow("report directory must be outside the scan target");
    await expect(access(join(targetParent, "nested"))).rejects.toThrow();
  });

  it("rejects a report path redirected inside the target after validation", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const parent = join(root, "report-race");
    const outDir = join(parent, "nested");
    reportPathRace.ancestor = parent;
    reportPathRace.target = repo;

    await expect(
      runScanCommand(scanArgs(repo, outDir), ioOf()),
    ).rejects.toThrow("report directory must be outside the scan target");
    await expect(access(join(outDir, "findings.json"))).rejects.toThrow();
  });

  it("rejects a dangling output symlink before mkdir follows it", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const targetParent = join(repo, "reports");
    await mkdir(targetParent);
    const alias = join(root, "future-report");
    await symlink(join(targetParent, "run"), alias, "dir");
    const outDir = join(alias, "nested");

    await expect(
      runScanCommand(scanArgs(repo, outDir), ioOf()),
    ).rejects.toThrow("report directory contains an unresolved symlink");
    await expect(access(join(targetParent, "run"))).rejects.toThrow();
  });

  it("rejects an output below a symlink loop before mkdir", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const loop = join(root, "report-loop");
    await symlink(loop, loop, "dir");
    const outDir = join(loop, "nested");

    await expect(
      runScanCommand(scanArgs(repo, outDir), ioOf()),
    ).rejects.toMatchObject({
      code: "ELOOP",
    });
    await expect(access(outDir)).rejects.toThrow();
  });

  it("keeps the exit code and warns when closing the report history fails", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    historyControls.failCloseScope = "report";
    const io = ioOf();
    const code = await runScanCommand(scanArgs(repo, join(root, "out")), io);
    expect(code).toBe(0);
    expect(io.stderr.join("")).toMatch(
      /warning: closing scan resources failed: .*injected report\.close/,
    );
  });

  it("keeps the default report directory beside the target", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const args: ScanArgs = {
      command: "scan",
      target: repo,
      flags: { noCache: true, streams: [] },
    };
    const code = await runScanCommand(args, ioOf());
    expect(code).toBe(0);
    const reportDirs = (await readdir(root)).filter((entry) =>
      entry.startsWith("code-scanner-report-"),
    );
    expect(reportDirs).toHaveLength(1);
    const reportDir = reportDirs.at(0);
    if (reportDir === undefined) {
      throw new Error("default report directory was not created");
    }
    expect(await scannedPaths(join(root, reportDir))).toContain("src/a.ts");
  });
});

describe("runScanCommand: findings.db covers every reported file", () => {
  it("persists read-phase skipped/error rows matching findings.json", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
    roots.push(root);
    const repo = join(root, "repo");
    setHistoryPath(repo);
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src/a.ts"), "export const a = 1;\n", "utf8");
    await writeFile(join(repo, "gone.txt"), "deleted after git add\n", "utf8");
    await writeFile(join(repo, "locked.txt"), "unreadable\n", "utf8");
    await symlink("src/a.ts", join(repo, "link.ts"));
    await writeFile(
      join(repo, "code-scanner.config.json"),
      JSON.stringify({ streams: [] }),
      "utf8",
    );
    git(repo, ["init", "-q"]);
    git(repo, ["add", "src/a.ts", "gone.txt", "locked.txt", "link.ts"]);
    // Tracked in the index but wrong in the worktree: gone.txt →
    // skipped(missing), locked.txt → error(file-read-failed),
    // link.ts → skipped(symlink). None of them forms a group.
    await rm(join(repo, "gone.txt"));
    await chmod(join(repo, "locked.txt"), 0o000);

    const outDir = join(root, "out");
    const io = ioOf();
    const code = await runScanCommand(scanArgs(repo, outDir), io);
    expect(code).toBe(3);
    expect(io.stderr.join("")).toContain(
      "warning: 1 file could not be checked (file-read-failed: 1)",
    );

    const doc = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { files: readonly FileVerdict[] };
    const store = openHistory(join(outDir, "findings.db"));
    try {
      const scan = store.listScans({ limit: 1, offset: 0 })[0];
      if (scan === undefined) {
        throw new Error("no scan row in findings.db");
      }
      const rows = new Map(store.files(scan.id).map((row) => [row.path, row]));
      // Every verdict the report lists must have a matching files row —
      // read-phase rejects included (they never reached a group).
      expect([...rows.keys()].sort()).toEqual(
        doc.files.map((file) => file.path).sort(),
      );
      for (const file of doc.files) {
        const row = rows.get(file.path);
        expect(row?.verdict, file.path).toBe(file.verdict);
        expect(row?.skipReason, file.path).toBe(
          file.verdict === "skipped" ? file.reason : undefined,
        );
        expect(row?.errorCode, file.path).toBe(
          file.verdict === "error" ? file.code : undefined,
        );
      }
      expect(rows.get("link.ts")).toMatchObject({
        verdict: "skipped",
        skipReason: "symlink",
      });
      expect(rows.get("gone.txt")).toMatchObject({
        verdict: "skipped",
        skipReason: "missing",
      });
      expect(rows.get("locked.txt")).toMatchObject({
        verdict: "error",
        errorCode: "file-read-failed",
      });
      // No detector ran — no resume keys may exist.
      expect(store.completedKeys(scan.id).size).toBe(0);
    } finally {
      store.close();
    }
  });
});

describe("runScanCommand: read-phase exclusions under Pi", () => {
  it("writes the report when a binary and a symlink sit outside Pi", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
    roots.push(root);
    const repo = join(root, "repo");
    setHistoryPath(repo);
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src/a.ts"), "export const a = 1;\n", "utf8");
    // A NUL byte makes blob.bin a binary pseudo-group; link.ts is cut
    // before any detector. Both stay outside Pi's selection domain
    // (spec scan-orchestration: pi coverage).
    await writeFile(join(repo, "blob.bin"), Buffer.from([0x50, 0x00, 0x01]));
    await symlink("src/a.ts", join(repo, "link.ts"));
    git(repo, ["init", "-q"]);
    git(repo, ["add", "src/a.ts", "blob.bin", "link.ts"]);
    preflightGate.bypass = true;

    const outDir = join(root, "out");
    const configPath = join(root, "trusted.json");
    await writeFile(configPath, JSON.stringify({ pi: PI_SECTION }));
    const args = scanArgs(repo, outDir);
    const code = await runScanCommand(
      { ...args, configPath, flags: { ...args.flags, streams: ["pi"] } },
      ioOf(),
    );

    expect(code).toBe(0);
    expect(detectorControls.calls).toEqual(["src/a.ts"]);
    const summary = JSON.parse(
      await readFile(join(outDir, "summary.json"), "utf8"),
    ) as { piCoverage: unknown };
    expect(summary.piCoverage).toEqual({
      mode: "full",
      eligible: 1,
      selected: 1,
      checked: 1,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 1,
    });
    const excluded = { piStatus: "technical-skip", piReason: "file-excluded" };
    const doc = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { files: readonly FileVerdict[] };
    const files = new Map(doc.files.map((file) => [file.path, file]));
    expect(files.get("blob.bin")).toMatchObject({
      verdict: "skipped",
      reason: "binary",
      ...excluded,
    });
    expect(files.get("link.ts")).toMatchObject({
      verdict: "skipped",
      reason: "symlink",
      ...excluded,
    });
    const store = openHistory(join(outDir, "findings.db"));
    try {
      const scan = store.listScans({ limit: 1, offset: 0 })[0];
      if (scan === undefined) {
        throw new Error("no scan row in findings.db");
      }
      const rows = new Map(store.files(scan.id).map((row) => [row.path, row]));
      expect(rows.get("link.ts")).toMatchObject({
        skipReason: "symlink",
        ...excluded,
      });
    } finally {
      store.close();
    }
  });
});

describe("runScanCommand: central history identity", () => {
  it(
    "persists the canonical target when the CLI scans a symlink alias",
    async () => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      const alias = join(root, "repo-alias");
      await symlink(repo, alias, "dir");
      expect(
        await runScanCommand(
          scanArgs(alias, join(root, "canonical-history-report")),
          ioOf(),
        ),
      ).toBe(0);

      const central = openHistory(historyPath.value);
      try {
        const scans = central.listScans({ limit: 1, offset: 0 });
        expect(scans).toHaveLength(1);
        expect(scans[0]?.targetDir).toBe(await realpath(repo));
      } finally {
        central.close();
      }
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("uses CODESCAN_HISTORY_PATH and leaves the default database untouched", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const overridePath = join(root, "override-history", "history.db");
    const defaultPath = historyPath.value;
    const outDir = join(root, "override-report");

    expect(
      await runScanCommand(
        scanArgs(repo, outDir),
        ioOf({ CODESCAN_HISTORY_PATH: overridePath }),
      ),
    ).toBe(0);

    const override = openHistory(overridePath);
    try {
      expect(override.listScans({ limit: 1, offset: 0 })).toHaveLength(1);
    } finally {
      override.close();
    }
    await expect(readFile(defaultPath)).rejects.toThrow();
  });

  it("rejects the deferred judge config before detector creation", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    await writeFile(
      join(repo, "code-scanner.config.json"),
      JSON.stringify({ streams: [], judge: "jev" }),
      "utf8",
    );
    const outDir = join(root, "rejected-report");
    const args = scanArgs(repo, outDir);
    const io = ioOf({ TYPESAFE_API_KEY: "fixture-api-key" });

    await expect(runScanCommand(args, io)).resolves.toBe(2);
    expect(io.stderr.join("")).toContain(
      'judge config key "judge": is not a known config key',
    );
    expect(detectorControls.calls).toEqual([]);
    await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();
  });

  it.each(["jev", "off"])(
    "rejects legacy judge config value %s before a scan is recorded",
    async (judge) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      await writeFile(
        join(repo, "code-scanner.config.json"),
        JSON.stringify({ streams: [], judge }),
        "utf8",
      );
      const outDir = join(root, "rejected-legacy-report");
      const args = scanArgs(repo, outDir);
      const io = ioOf({ TYPESAFE_API_KEY: "fixture-api-key" });

      await expect(runScanCommand(args, io)).resolves.toBe(2);
      expect(io.stderr.join("")).toContain(
        'judge config key "judge": is not a known config key',
      );
      expect(detectorControls.calls).toEqual([]);
      await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();

      const central = openHistory(historyPath.value);
      try {
        expect(central.listScans({ limit: 1, offset: 0 })).toEqual([]);
      } finally {
        central.close();
      }
    },
  );

  it("prints the --streams oss hint after the preflight issues", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const io = ioOf();
    const args = scanArgs(repo, join(root, "hinted-report"));
    const code = await runScanCommand(
      { ...args, flags: { ...args.flags, streams: ["pi"] } },
      io,
    );
    expect(code).toBe(2);
    const lines = io.stderr.join("").trimEnd().split("\n");
    expect(lines.at(-1)).toContain("--streams oss");
    expect(lines.slice(0, -1).join("\n")).toContain(
      "providerId, apiKeyEnv, modelId",
    );
  });

  it("refuses a held central lock before creating the report or detectors", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const lockOwner = openHistory(historyPath.value);
    expect(lockOwner.acquireRun("foreign-scan", "foreign-owner", 45_000)).toBe(
      "foreign-owner",
    );

    const outDir = join(root, "blocked-report");
    const io = ioOf();
    try {
      expect(await runScanCommand(scanArgs(repo, outDir), io)).toBe(2);
      expect(io.stdout).toEqual([]);
      const text = io.stderr.join("");
      expect(text).toContain("another scan is running");
      expect(text).toContain(historyPath.value);
      expect(text).toContain("45 s");
      expect(text).toContain("CODESCAN_HISTORY_PATH");
      await expect(
        readFile(join(outDir, "findings.json"), "utf8"),
      ).rejects.toThrow();
    } finally {
      lockOwner.releaseRun("foreign-owner");
      lockOwner.close();
    }
  });

  it("refuses unavailable central history before creating the report", async () => {
    const { root, repo } = await makeRepo();
    const blocker = join(root, "history-parent-is-a-file");
    await writeFile(blocker, "not a directory", "utf8");
    historyPath.value = join(blocker, "history.db");

    const outDir = join(root, "unavailable-report");
    const io = ioOf();
    expect(await runScanCommand(scanArgs(repo, outDir), io)).toBe(2);
    expect(io.stdout).toEqual([]);
    const text = io.stderr.join("");
    expect(text).toContain("central history is unavailable");
    expect(text).toContain(historyPath.value);
    expect(text).toMatch(/reason: history: unsafe database directory/);
    expect(text).toContain("CODESCAN_HISTORY_PATH");
    await expect(
      readFile(join(outDir, "findings.json"), "utf8"),
    ).rejects.toThrow();
  });

  it("pulses the central lease while preflight is still running", async () => {
    vi.useFakeTimers();
    const { repo } = await makeRepo();
    setHistoryPath(repo);
    const gate: { entered?: () => void; release?: () => void } = {};
    const entered = new Promise<void>((resolve) => {
      gate.entered = resolve;
    });
    preflightGate.wait = () =>
      new Promise<void>((resolve) => {
        gate.release = resolve;
        gate.entered?.();
      });
    const running = runScanCommand(
      scanArgs(repo, join(dirname(repo), "pulse-report")),
      ioOf(),
    );
    const reader = await entered.then(
      () => new DatabaseSync(historyPath.value, { readOnly: true }),
    );
    try {
      const before = reader
        .prepare("SELECT scan_id, heartbeat_at FROM run_lock WHERE id = 1")
        .get();
      expect(before).toBeDefined();
      await vi.advanceTimersByTimeAsync(30_000);
      const after = reader
        .prepare("SELECT heartbeat_at FROM run_lock WHERE id = 1")
        .get();
      expect(Number(after?.heartbeat_at)).toBeGreaterThan(
        Number(before?.heartbeat_at),
      );
    } finally {
      reader.close();
      gate.release?.();
      await running;
      preflightGate.wait = undefined;
      vi.useRealTimers();
    }
  });

  it("uses one collision-free UUID in central and report histories", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-23T00:00:00.000Z"));
    try {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      const firstOut = join(root, "report-first");
      expect(await runScanCommand(scanArgs(repo, firstOut), ioOf())).toBe(0);
      expect(historyControls.events.indexOf("report.finishScan")).toBeLessThan(
        historyControls.events.indexOf("central.finishScan"),
      );

      const central = openHistory(historyPath.value);
      const centralScans = central.listScans({ limit: 10, offset: 0 });
      expect(centralScans).toHaveLength(1);
      const centralScan = centralScans[0];
      expect(centralScan?.status).toBe("completed");
      expect(
        Object.keys(centralScan?.summary as Record<string, unknown>).sort(),
      ).toEqual(["counts", "durationMs", "pi", "timings", "usage"]);
      expect(central.scanRuns(centralScan?.id ?? "")[0]?.detail).toEqual({
        usage: (centralScan?.summary as { usage: unknown }).usage,
      });
      const centralId = centralScans[0]?.id;
      expect(centralId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      const local = openHistory(join(firstOut, "findings.db"));
      expect(local.getScan(centralId ?? "")?.id).toBe(centralId);
      expect(local.getScan(centralId ?? "")?.summary).toEqual(
        centralScan?.summary,
      );
      local.close();
      central.close();

      const secondOut = join(root, "report-second");
      expect(await runScanCommand(scanArgs(repo, secondOut), ioOf())).toBe(0);
      const latest = openHistory(historyPath.value);
      const ids = latest
        .listScans({ limit: 10, offset: 0 })
        .map((scan) => scan.id);
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
      latest.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["central.recordGroup", "report.recordGroup"])(
    "drains and closes after the %s sink fails",
    async (failAt) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      historyControls.failAt = failAt;
      const outDir = join(root, `failed-${failAt}`);

      await expect(
        runScanCommand(scanArgs(repo, outDir), ioOf()),
      ).rejects.toThrow(`injected ${failAt}`);

      expect(historyControls.events).toContain("report.close");
      expect(historyControls.events).toContain("central.close");
      expect(historyControls.writesAfterClose).toEqual([]);
      const groupWrites = historyControls.events.filter((event) =>
        event.endsWith(".recordGroup"),
      );
      expect(groupWrites[0]).toBe("central.recordGroup");
      if (failAt === "report.recordGroup") {
        expect(groupWrites[1]).toBe("report.recordGroup");
      } else {
        expect(groupWrites).not.toContain("report.recordGroup");
      }

      const central = openHistory(historyPath.value);
      try {
        expect(central.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(
          "failed",
        );
      } finally {
        central.close();
      }
      const report = openHistory(join(outDir, "findings.db"));
      try {
        expect(report.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(
          "failed",
        );
      } finally {
        report.close();
      }
    },
  );
});

describe("runScanCommand: pre-dispatch manifest", () => {
  it("records a completed empty manifest in both histories without file rows", async () => {
    const { root, repo } = await makeEmptyRepo();
    setHistoryPath(repo);
    const outDir = join(root, "empty-report");

    expect(await runScanCommand(scanArgs(repo, outDir), ioOf())).toBe(0);

    const central = openHistory(historyPath.value);
    const local = openHistory(join(outDir, "findings.db"));
    try {
      const scan = central.listScans({ limit: 1, offset: 0 })[0];
      expect(scan).toBeDefined();
      expect(central.manifest(scan?.id ?? "")).toEqual([]);
      expect(local.manifest(scan?.id ?? "")).toEqual([]);
      expect(central.files(scan?.id ?? "")).toEqual([]);
      expect(local.files(scan?.id ?? "")).toEqual([]);
      expect(historyControls.events).toContain("central.recordManifest");
      expect(historyControls.events).toContain("report.recordManifest");
      expect(historyControls.events).toContain("central.recordManifestHashes");
      expect(historyControls.events).toContain("report.recordManifestHashes");
    } finally {
      local.close();
      central.close();
    }
  });

  it("persists tracked paths, modes, and read hashes before a stopped dispatch", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    preflightGate.bypass = true;
    detectorControls.stopAtPath = "report/old.html";
    const outDir = join(root, "stopped-report");
    const args = scanArgs(repo, outDir);

    await runScanCommand(
      {
        ...args,
        flags: {
          ...args.flags,
          streams: ["oss"],
          concurrency: 1,
        },
      },
      ioOf(),
    );

    const central = openHistory(historyPath.value);
    const local = openHistory(join(outDir, "findings.db"));
    try {
      const scan = central.listScans({ limit: 1, offset: 0 })[0];
      expect(scan?.status).toBe("stopped-manual");
      const expectedManifest = Object.entries(REPO_FILES)
        .map(([path, contents]) => ({
          path,
          mode: 0o10_0644,
          sha256: createHash("sha256").update(contents).digest("hex"),
        }))
        .sort((left, right) => left.path.localeCompare(right.path));
      expect(central.manifest(scan?.id ?? "")).toEqual(expectedManifest);
      expect(local.manifest(scan?.id ?? "")).toEqual(expectedManifest);

      const fileRows = central.files(scan?.id ?? "");
      expect(fileRows.map((file) => file.path)).not.toContain("src/a.ts");
      expect(expectedManifest.map((entry) => entry.path)).toContain("src/a.ts");
      expect(detectorControls.calls).toContain("report/old.html");
      expect(detectorControls.calls).not.toContain("src/a.ts");
      expect(
        historyControls.events.indexOf("report.recordManifestHashes"),
      ).toBeLessThan(historyControls.events.indexOf("central.recordGroup"));
    } finally {
      local.close();
      central.close();
    }
  });

  it.each([
    "central.recordManifest",
    "report.recordManifest",
    "central.recordManifestHashes",
    "report.recordManifestHashes",
  ])(
    "fails before detector dispatch when %s cannot persist",
    async (failAt) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      preflightGate.bypass = true;
      historyControls.failAt = failAt;
      const outDir = join(root, `manifest-failed-${failAt}`);
      const args = scanArgs(repo, outDir);

      await expect(
        runScanCommand(
          {
            ...args,
            flags: { ...args.flags, streams: ["oss"], concurrency: 1 },
          },
          ioOf(),
        ),
      ).rejects.toThrow(`injected ${failAt}`);

      expect(detectorControls.calls).toEqual([]);
      await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();
      const central = openHistory(historyPath.value);
      const local = openHistory(join(outDir, "findings.db"));
      try {
        expect(central.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(
          "failed",
        );
        expect(local.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(
          "failed",
        );
        expect(historyControls.events).toContain(failAt);
      } finally {
        local.close();
        central.close();
      }
    },
  );
});
