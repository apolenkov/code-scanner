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

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clearStopRequest, isStopRequested } from "../exit-code/exit-codes.js";
import { readFullScanMark, writeFullScanMark } from "../pi/full-scan-mark.js";
import { setField } from "../test-utils/async-fixture/mutable-fixture.js";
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
} from "../test-utils/async-fixture/scan-command.fixture.js";
import {
  detectorControls,
  historyControls,
  historyPath,
  preflightGate,
} from "../test-utils/async-fixture/scan-command-mocks.fixture.js";
import { runScanCommand } from "./scan-command.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).historyMock(
    importOriginal,
  ),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).detectorsMock(
    importOriginal,
  ),
);
vi.mock("../preflight/preflight.js", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).preflightMock(
    importOriginal,
  ),
);
vi.mock("../preflight/report-paths.js", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).reportPathsMock(
    importOriginal,
  ),
);
vi.mock("../viewer-template.js", async () =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).viewerTemplateMock(),
);

/** Temp git repo with a valid index but no tracked files. */
type StopSignal = "SIGINT" | "SIGTERM" | "SIGHUP";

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
      await writeFile(
        configPath,
        JSON.stringify({
          pi: { ...PI_SECTION, pinFromEndpoint: true },
        }),
      );
      await splitStep0004({ stopped, repo, root, configPath, status, dataDir, oldMark });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: stop signals", () => {
  const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const EXIT_OF = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
  const runStopped = async (signals: StopSignal[]): Promise<number> => {
    return splitStep0009(signals);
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
      setField(preflightGate, "bypass", true);
      setField(detectorControls, "errorAtPath", "report/old.html");
      await splitStep0005(repo, root);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0011({ SIGNALS, runStopped, EXIT_OF, lastStatus });
});

describe("runScanCommand: pre-dispatch manifest", () => {
  it("records a completed empty manifest in both histories without file rows", async () => {
    const { root, repo } = await makeEmptyRepo();
    setHistoryPath(repo);
    const outDir = join(root, "empty-report");

    expect(await runScanCommand(scanArgs(repo, outDir), ioOf())).toBe(0);

    const central = openHistory(historyPath.value);
    splitStep0008(outDir, central);
  });

  it("persists tracked paths, modes, and read hashes before a stopped dispatch", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    setField(preflightGate, "bypass", true);
    await splitStep0010(root, repo);
  });

  it.each([
    "central.recordManifest",
    "report.recordManifest",
    "central.recordManifestHashes",
    "report.recordManifestHashes",
  ])("fails before detector dispatch when %s cannot persist", async (failAt) => {
    await splitStep0013(failAt);
  });
});

interface SplitStep0001Context {
  readonly status: string;
  readonly dataDir: string;
  readonly stopped: boolean;
  readonly oldMark: 1_600_000_000_000;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { status, dataDir, stopped, oldMark } = splitContext;
  const store = openHistory(historyPath.value);
  try {
    expect(store.listScans({ limit: 1, offset: 0 })[0]?.status).toBe(status);
  } finally {
    store.close();
  }
  const mark = await readFullScanMark(dataDir);
  if (stopped) expect(mark).toBe(oldMark);
  else expect(mark).toBeGreaterThan(oldMark);
}

function splitStep0002(
  SIGNALS: readonly ["SIGINT", "SIGTERM", "SIGHUP"],
  runStopped: (signals: StopSignal[]) => Promise<number>,
): void {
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
      expect(SIGNALS.map((name) => process.listenerCount(name))).toEqual(before);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

interface SplitStep0003Context {
  readonly central: import("@codescan/history").HistoryStore;
  readonly scan: import("@codescan/history").ScanRecord | undefined;
  readonly expectedManifest: { path: string; mode: number; sha256: string }[];
  readonly local: import("@codescan/history").HistoryStore;
}
function splitStep0003(splitContext: SplitStep0003Context): void {
  const { central, scan, expectedManifest, local } = splitContext;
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
}

interface SplitStep0004Context {
  readonly stopped: boolean;
  readonly repo: string;
  readonly root: string;
  readonly configPath: string;
  readonly status: string;
  readonly dataDir: string;
  readonly oldMark: 1_600_000_000_000;
}
async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { stopped, repo, root, configPath, status, dataDir, oldMark } = splitContext;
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
  await splitStep0001({ status, dataDir, stopped, oldMark });
}

async function splitStep0005(repo: string, root: string): Promise<void> {
  setField(detectorControls, "stopAtPath", "report2/keep.txt");
  setField(detectorControls, "signals", ["SIGTERM"]);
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
  expect(io.stderr.join("")).toContain("warning: 1 file could not be checked (oss-fio-timeout: 1)");
  clearStopRequest();
}

function splitStep0006(outDir: string, central: import("@codescan/history").HistoryStore): void {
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
    splitStep0003({ central, scan, expectedManifest, local });
  } finally {
    local.close();
    central.close();
  }
}

interface SplitStep0007Context {
  readonly SIGNALS: readonly ["SIGINT", "SIGTERM", "SIGHUP"];
  readonly runStopped: (signals: StopSignal[]) => Promise<number>;
  readonly signal: "SIGINT" | "SIGTERM" | "SIGHUP";
  readonly EXIT_OF: { readonly SIGINT: 130; readonly SIGTERM: 143; readonly SIGHUP: 129 };
  readonly lastStatus: () => string | undefined;
}
async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { SIGNALS, runStopped, signal, EXIT_OF, lastStatus } = splitContext;
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("unexpected process.exit");
  });
  const before = SIGNALS.map((name) => process.listenerCount(name));
  const code = await runStopped([signal]);
  expect(code).toBe(EXIT_OF[signal]);
  expect(isStopRequested()).toBe(true);
  clearStopRequest();
  expect(lastStatus()).toBe("stopped-manual");
  expect(exit).not.toHaveBeenCalled();
  expect(detectorControls.emergencyCleanups).toEqual([]);
  expect(SIGNALS.map((name) => process.listenerCount(name))).toEqual(before);
}

function splitStep0008(outDir: string, central: import("@codescan/history").HistoryStore): void {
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
}

async function splitStep0009(signals: StopSignal[]): Promise<number> {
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
}

async function splitStep0010(root: string, repo: string): Promise<void> {
  setField(detectorControls, "stopAtPath", "report/old.html");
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
  splitStep0006(outDir, central);
}

interface SplitStep0011Context {
  readonly SIGNALS: readonly ["SIGINT", "SIGTERM", "SIGHUP"];
  readonly runStopped: (signals: StopSignal[]) => Promise<number>;
  readonly EXIT_OF: { readonly SIGINT: 130; readonly SIGTERM: 143; readonly SIGHUP: 129 };
  readonly lastStatus: () => string | undefined;
}
function splitStep0011(splitContext: SplitStep0011Context): void {
  const { SIGNALS, runStopped, EXIT_OF, lastStatus } = splitContext;
  it.each(SIGNALS)(
    "%s aborts the scan once, runs no emergency exit and unhooks the listeners",
    async (signal) => {
      await splitStep0007({ SIGNALS, runStopped, signal, EXIT_OF, lastStatus });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0002(SIGNALS, runStopped);
}

async function splitStep0012(outDir: string, failAt: string): Promise<void> {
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
}

async function splitStep0013(failAt: string): Promise<void> {
  const { root, repo } = await makeRepo();
  setHistoryPath(repo);
  setField(preflightGate, "bypass", true);
  setField(historyControls, "failAt", failAt);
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
  await splitStep0012(outDir, failAt);
}
