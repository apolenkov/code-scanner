// Scan-command integration (spec catalog-report report-dir boundary):
// an explicit --out inside the scanned repository is rejected before it
// can be created; a same-prefix sibling remains outside.
// Runs the real composition end to end on a temp git repo: an empty
// `streams` config keeps the run offline (preflight checks only git,
// zero detectors are built). The viewer bundle is a build artifact, so
// loadHtmlTemplate is stubbed — the writer only needs the JSON marker.

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { clearStopRequest, isStopRequested } from "../exit-code/exit-codes.js";
import * as preflight from "../preflight/preflight.js";
import * as probes from "../preflight/tool-probe.js";
import { setField } from "../test-utils/scan/mutable-fixture.js";
import {
  cleanupFixtures,
  git,
  ioOf,
  makeRepo,
  PI_SECTION,
  REAL_SCAN_TIMEOUT_MS,
  REPO_FILES,
  roots,
  scanArgs,
  setHistoryPath,
} from "../test-utils/scan/scan-command.fixture.js";
import {
  detectorControls,
  historyControls,
  historyPath,
  preflightGate,
} from "../test-utils/scan/scan-command-mocks.fixture.js";
import {
  openHistory,
  readFullScanMark,
  runScanCommand,
  writeFullScanMark,
} from "../test-utils/scan/scan-command-runtime.fixture.js";

type StopSignal = "SIGINT" | "SIGTERM" | "SIGHUP";

/** Temp git repo with a valid index but no tracked files. */
const makeEmptyRepo = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-scan-empty-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  await writeFile(join(repo, "code-scanner.config.json"), JSON.stringify({ streams: [] }), "utf8");
  git(repo, ["init", "-q"]);
  return { root, repo };
};

afterEach(cleanupFixtures);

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
      await writeFile(configPath, JSON.stringify({ pi: { ...PI_SECTION, pinFromEndpoint: true } }));
      await runEndpointPinnedScan({ root, repo, configPath, stopped });
      await assertFullScanMark({ status, dataDir, stopped, oldMark });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const EXIT_CODE_BY_SIGNAL = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

const runStoppedScan = async (signals: StopSignal[]): Promise<number> => {
  const { root, repo } = await makeRepo();
  setHistoryPath(repo);
  setField(preflightGate, "bypass", true);
  setField(detectorControls, "stopAtPath", "report/old.html");
  setField(detectorControls, "signals", signals);
  const args = scanArgs(repo, join(root, "out"));
  return runScanCommand(
    { ...args, flags: { ...args.flags, streams: ["oss"], concurrency: 1 } },
    ioOf(),
  );
};

const latestScanStatus = (): string | undefined => {
  const store = openHistory(historyPath.value);
  try {
    return store.listScans({ limit: 1, offset: 0 })[0]?.status;
  } finally {
    store.close();
  }
};

describe("runScanCommand: stop signal precedence", () => {
  it(
    "a stop signal wins over the check-error code 3",
    async () => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      setField(preflightGate, "bypass", true);
      setField(detectorControls, "errorAtPath", "report/old.html");
      setField(detectorControls, "stopAtPath", "report2/keep.txt");
      setField(detectorControls, "signals", ["SIGTERM"]);
      const io = ioOf();
      const args = scanArgs(repo, join(root, "out"));
      const code = await runScanCommand(
        { ...args, flags: { ...args.flags, streams: ["oss"], concurrency: 1 } },
        io,
      );
      expect(code).toBe(143);
      expect(io.stderr.join("")).toContain(
        "warning: 1 file could not be checked (oss-fio-timeout: 1)",
      );
      clearStopRequest();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: single stop signal", () => {
  it.each(STOP_SIGNALS)(
    "%s aborts the scan once, runs no emergency exit and unhooks the listeners",
    async (signal) => {
      const exit = vi.spyOn(process, "exit").mockImplementation(() => {
        throw new Error("unexpected process.exit");
      });
      const before = STOP_SIGNALS.map((name) => process.listenerCount(name));

      const code = await runStoppedScan([signal]);

      expect(code).toBe(EXIT_CODE_BY_SIGNAL[signal]);
      expect(isStopRequested()).toBe(true);
      clearStopRequest();
      expect(latestScanStatus()).toBe("stopped-manual");
      expect(exit).not.toHaveBeenCalled();
      expect(detectorControls.emergencyCleanups).toEqual([]);
      expect(STOP_SIGNALS.map((name) => process.listenerCount(name))).toEqual(before);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: second stop signal", () => {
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
      const before = STOP_SIGNALS.map((name) => process.listenerCount(name));

      await runStoppedScan([first, second]);

      expect(exit).toHaveBeenCalledExactlyOnceWith(130);
      expect(detectorControls.emergencyCleanups).toEqual(["cleanup"]);
      expect(STOP_SIGNALS.map((name) => process.listenerCount(name))).toEqual(before);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: pre-dispatch manifest", () => {
  it("records a completed empty manifest in both histories without file rows", async () => {
    const { root, repo } = await makeEmptyRepo();
    setHistoryPath(repo);
    const outDir = join(root, "empty-report");

    expect(await runScanCommand(scanArgs(repo, outDir), ioOf())).toBe(0);
    assertEmptyManifest(outDir);
  });

  it("persists tracked paths, modes, and read hashes before a stopped dispatch", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    setField(preflightGate, "bypass", true);
    setField(detectorControls, "stopAtPath", "report/old.html");
    const outDir = join(root, "stopped-report");
    const args = scanArgs(repo, outDir);

    await runScanCommand(
      { ...args, flags: { ...args.flags, streams: ["oss"], concurrency: 1 } },
      ioOf(),
    );
    assertStoppedManifest(outDir);
  });
});

describe("runScanCommand: manifest write failure", () => {
  it.each([
    "central.recordManifest",
    "report.recordManifest",
    "central.recordManifestHashes",
    "report.recordManifestHashes",
  ])("fails before detector dispatch when %s cannot persist", async (failAt) => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    setField(preflightGate, "bypass", true);
    setField(historyControls, "failAt", failAt);
    const outDir = join(root, `manifest-failed-${failAt}`);
    const args = scanArgs(repo, outDir);

    await expect(
      runScanCommand(
        { ...args, flags: { ...args.flags, streams: ["oss"], concurrency: 1 } },
        ioOf(),
      ),
    ).rejects.toThrow(`injected ${failAt}`);
    await assertManifestFailure(outDir, failAt);
  });
});

interface PinnedScanOptions {
  readonly root: string;
  readonly repo: string;
  readonly configPath: string;
  readonly stopped: boolean;
}

const runEndpointPinnedScan = async (options: PinnedScanOptions): Promise<void> => {
  const { root, repo, configPath, stopped } = options;
  setField(preflightGate, "bypass", true);
  setField(detectorControls, "stopAtPath", stopped ? "report/old.html" : undefined);
  const args = scanArgs(repo, join(root, "out"));
  await runScanCommand(
    {
      ...args,
      configPath,
      flags: { ...args.flags, streams: ["pi"], piBatch: false },
    },
    ioOf(),
  );
};

interface FullScanMarkCheck {
  readonly status: string;
  readonly dataDir: string;
  readonly stopped: boolean;
  readonly oldMark: number;
}

const assertFullScanMark = async (check: FullScanMarkCheck): Promise<void> => {
  const { status, dataDir, stopped, oldMark } = check;
  const store = openHistory(historyPath.value);
  try {
    expect(store.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(status);
  } finally {
    store.close();
  }
  const mark = await readFullScanMark(dataDir);
  if (stopped) expect(mark).toBe(oldMark);
  else expect(mark).toBeGreaterThan(oldMark);
};

const assertEmptyManifest = (outDir: string): void => {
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
};

const expectedRepoManifest = (): { path: string; mode: number; sha256: string }[] =>
  Object.entries(REPO_FILES)
    .map(([path, contents]) => ({
      path,
      mode: 0o10_0644,
      sha256: createHash("sha256").update(contents).digest("hex"),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));

const assertStoppedManifest = (outDir: string): void => {
  const central = openHistory(historyPath.value);
  const local = openHistory(join(outDir, "findings.db"));
  try {
    const scan = central.listScans({ limit: 1, offset: 0 })[0];
    expect(scan?.status).toBe("stopped-manual");
    const expectedManifest = expectedRepoManifest();
    expect(central.manifest(scan?.id ?? "")).toEqual(expectedManifest);
    expect(local.manifest(scan?.id ?? "")).toEqual(expectedManifest);
    const fileRows = central.files(scan?.id ?? "");
    expect(fileRows.map((file) => file.path)).not.toContain("src/a.ts");
    expect(expectedManifest.map((entry) => entry.path)).toContain("src/a.ts");
    expect(detectorControls.calls).toContain("report/old.html");
    expect(detectorControls.calls).not.toContain("src/a.ts");
    expect(historyControls.events.indexOf("report.recordManifestHashes")).toBeLessThan(
      historyControls.events.indexOf("central.recordGroup"),
    );
  } finally {
    local.close();
    central.close();
  }
};

const assertManifestFailure = async (outDir: string, failAt: string): Promise<void> => {
  expect(detectorControls.calls).toEqual([]);
  await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();
  const central = openHistory(historyPath.value);
  const local = openHistory(join(outDir, "findings.db"));
  try {
    expect(central.listScans({ limit: 1, offset: 0 })[0]?.status).toBe("failed");
    expect(local.listScans({ limit: 1, offset: 0 })[0]?.status).toBe("failed");
    expect(historyControls.events).toContain(failAt);
  } finally {
    local.close();
    central.close();
  }
};

it(
  "returns 130 on SIGINT during preflight",
  async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    setField(preflightGate, "bypass", true);
    setField(preflightGate, "wait", () => {
      process.emit("SIGINT");
      return Promise.resolve();
    });
    try {
      expect(await runScanCommand(scanArgs(repo, join(root, "out")), ioOf())).toBe(130);
    } finally {
      clearStopRequest();
      setField(preflightGate, "wait", undefined);
    }
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "passes the stop signal to both preflight probes",
  async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const exec = vi.spyOn(probes, "execProbe");
    const http = vi.spyOn(probes, "httpProbeOnce").mockResolvedValue({ ok: true });
    vi.spyOn(preflight, "runPreflight").mockImplementationOnce(async (_, deps) => {
      await deps.probeUrl("https://example.invalid");
      process.emit("SIGINT");
      return { issues: [], notes: [], hints: [] };
    });
    try {
      expect(await runScanCommand(scanArgs(repo, join(root, "out")), ioOf())).toBe(130);
      const signal = exec.mock.calls[0]?.[2];
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(http.mock.calls[0]?.[2]).toBe(signal);
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.restoreAllMocks();
      clearStopRequest();
    }
  },
  REAL_SCAN_TIMEOUT_MS,
);
