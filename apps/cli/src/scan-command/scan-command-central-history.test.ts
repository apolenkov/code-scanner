import { readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setField } from "../test-utils/async-fixture/mutable-fixture.js";
import {
  cleanupFixtures,
  ioOf,
  makeRepo,
  REAL_SCAN_TIMEOUT_MS,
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

afterEach(cleanupFixtures);

describe("runScanCommand: central history identity", () => {
  it(
    "persists the canonical target when the CLI scans a symlink alias",
    async () => {
      await splitStep0007();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("uses CODESCAN_HISTORY_PATH and leaves the default database untouched", async () => {
    await splitStep0008();
  });

  it("rejects the deferred judge config before detector creation", async () => {
    await splitStep0009();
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
      await splitStep0013(root, repo);
    },
  );

  splitStep0017();
});

async function splitStep0001(
  reader: DatabaseSync,
  gate: { entered?: () => void; release?: () => void },
  running: Promise<number>,
): Promise<void> {
  try {
    const before = reader.prepare("SELECT scan_id, heartbeat_at FROM run_lock WHERE id = 1").get();
    expect(before).toBeDefined();
    await vi.advanceTimersByTimeAsync(30_000);
    const after = reader.prepare("SELECT heartbeat_at FROM run_lock WHERE id = 1").get();
    expect(Number(after?.heartbeat_at)).toBeGreaterThan(Number(before?.heartbeat_at));
  } finally {
    reader.close();
    gate.release?.();
    await running;
    setField(preflightGate, "wait", undefined);
    vi.useRealTimers();
  }
}

interface SplitStep0002Context {
  readonly centralScans: readonly import("@codescan/history").ScanRecord[];
  readonly firstOut: string;
  readonly centralScan: import("@codescan/history").ScanRecord | undefined;
  readonly central: import("@codescan/history").HistoryStore;
  readonly root: string;
  readonly repo: string;
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { centralScans, firstOut, centralScan, central, root, repo } = splitContext;
  const centralId = centralScans[0]?.id;
  expect(centralId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  const local = openHistory(join(firstOut, "findings.db"));
  expect(local.getScan(centralId ?? "")?.id).toBe(centralId);
  expect(local.getScan(centralId ?? "")?.summary).toEqual(centralScan?.summary);
  local.close();
  central.close();
  const secondOut = join(root, "report-second");
  expect(await runScanCommand(scanArgs(repo, secondOut), ioOf())).toBe(0);
  const latest = openHistory(historyPath.value);
  const ids = latest.listScans({ limit: 10, offset: 0 }).map((scan) => scan.id);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  latest.close();
}

function splitStep0003(outDir: string): void {
  const central = openHistory(historyPath.value);
  try {
    expect(central.listScans({ limit: 1, offset: 0 })[0]?.status).toBe("failed");
  } finally {
    central.close();
  }
  const report = openHistory(join(outDir, "findings.db"));
  try {
    expect(report.listScans({ limit: 1, offset: 0 })[0]?.status).toBe("failed");
  } finally {
    report.close();
  }
}

async function splitStep0004(firstOut: string, root: string, repo: string): Promise<void> {
  const central = openHistory(historyPath.value);
  const centralScans = central.listScans({ limit: 10, offset: 0 });
  expect(centralScans).toHaveLength(1);
  const centralScan = centralScans[0];
  expect(centralScan?.status).toBe("completed");
  expect(Object.keys(centralScan?.summary as Record<string, unknown>).toSorted()).toEqual([
    "counts",
    "durationMs",
    "pi",
    "timings",
    "usage",
  ]);
  expect(central.scanRuns(centralScan?.id ?? "")[0]?.detail).toEqual({
    usage: (centralScan?.summary as { usage: unknown }).usage,
  });
  await splitStep0002({ centralScans, firstOut, centralScan, central, root, repo });
}

async function splitStep0005(
  lockOwner: import("@codescan/history").HistoryStore,
  root: string,
  repo: string,
): Promise<void> {
  expect(lockOwner.acquireRun("foreign-scan", "foreign-owner", 45_000)).toBe("foreign-owner");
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
    await expect(readFile(join(outDir, "findings.json"), "utf8")).rejects.toThrow();
  } finally {
    lockOwner.releaseRun("foreign-owner");
    lockOwner.close();
  }
}

async function splitStep0006(failAt: string, root: string, repo: string): Promise<void> {
  setField(historyControls, "failAt", failAt);
  const outDir = join(root, `failed-${failAt}`);
  await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
    `injected ${failAt}`,
  );
  expect(historyControls.events).toContain("report.close");
  expect(historyControls.events).toContain("central.close");
  expect(historyControls.writesAfterClose).toEqual([]);
  const groupWrites = historyControls.events.filter((event) => event.endsWith(".recordGroup"));
  expect(groupWrites[0]).toBe("central.recordGroup");
  if (failAt === "report.recordGroup") {
    expect(groupWrites[1]).toBe("report.recordGroup");
  } else {
    expect(groupWrites).not.toContain("report.recordGroup");
  }
  splitStep0003(outDir);
}

async function splitStep0007(): Promise<void> {
  const { root, repo } = await makeRepo();
  setHistoryPath(repo);
  const alias = join(root, "repo-alias");
  await symlink(repo, alias, "dir");
  expect(
    await runScanCommand(scanArgs(alias, join(root, "canonical-history-report")), ioOf()),
  ).toBe(0);
  const central = openHistory(historyPath.value);
  try {
    const scans = central.listScans({ limit: 1, offset: 0 });
    expect(scans).toHaveLength(1);
    expect(scans[0]?.targetDir).toBe(await realpath(repo));
  } finally {
    central.close();
  }
}

async function splitStep0008(): Promise<void> {
  const { root, repo } = await makeRepo();
  setHistoryPath(repo);
  const overridePath = join(root, "override-history", "history.db");
  const defaultPath = historyPath.value;
  const outDir = join(root, "override-report");
  expect(
    await runScanCommand(scanArgs(repo, outDir), ioOf({ CODESCAN_HISTORY_PATH: overridePath })),
  ).toBe(0);
  const override = openHistory(overridePath);
  try {
    expect(override.listScans({ limit: 1, offset: 0 })).toHaveLength(1);
  } finally {
    override.close();
  }
  await expect(readFile(defaultPath)).rejects.toThrow();
}

async function splitStep0009(): Promise<void> {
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
  expect(io.stderr.join("")).toContain('judge config key "judge": is not a known config key');
  expect(detectorControls.calls).toEqual([]);
  await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();
}

async function splitStep0010(): Promise<void> {
  const { root, repo } = await makeRepo();
  const blocker = join(root, "history-parent-is-a-file");
  await writeFile(blocker, "not a directory", "utf8");
  setField(historyPath, "value", join(blocker, "history.db"));
  const outDir = join(root, "unavailable-report");
  const io = ioOf();
  expect(await runScanCommand(scanArgs(repo, outDir), io)).toBe(2);
  expect(io.stdout).toEqual([]);
  const text = io.stderr.join("");
  expect(text).toContain("central history is unavailable");
  expect(text).toContain(historyPath.value);
  expect(text).toMatch(/reason: history: unsafe database directory/);
  expect(text).toContain("CODESCAN_HISTORY_PATH");
  await expect(readFile(join(outDir, "findings.json"), "utf8")).rejects.toThrow();
}

async function splitStep0011(
  gate: { entered?: () => void; release?: () => void },
  repo: string,
  entered: Promise<void>,
): Promise<void> {
  setField(
    preflightGate,
    "wait",
    () =>
      new Promise<void>((resolve) => {
        setField(gate, "release", resolve);
        gate.entered?.();
      }),
  );
  const running = runScanCommand(scanArgs(repo, join(dirname(repo), "pulse-report")), ioOf());
  const reader = await entered.then(() => new DatabaseSync(historyPath.value, { readOnly: true }));
  await splitStep0001(reader, gate, running);
}

async function splitStep0012(): Promise<void> {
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

    await splitStep0004(firstOut, root, repo);
  } finally {
    vi.useRealTimers();
  }
}

async function splitStep0013(root: string, repo: string): Promise<void> {
  const outDir = join(root, "rejected-legacy-report");
  const args = scanArgs(repo, outDir);
  const io = ioOf({ TYPESAFE_API_KEY: "fixture-api-key" });
  await expect(runScanCommand(args, io)).resolves.toBe(2);
  expect(io.stderr.join("")).toContain('judge config key "judge": is not a known config key');
  expect(detectorControls.calls).toEqual([]);
  await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();
  const central = openHistory(historyPath.value);
  try {
    expect(central.listScans({ limit: 1, offset: 0 })).toEqual([]);
  } finally {
    central.close();
  }
}

function splitStep0014(): void {
  it("uses one collision-free UUID in central and report histories", async () => {
    await splitStep0012();
  });
  it.each(["central.recordGroup", "report.recordGroup"])(
    "drains and closes after the %s sink fails",
    async (failAt) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      await splitStep0006(failAt, root, repo);
    },
  );
}

function splitStep0015(): void {
  it("refuses unavailable central history before creating the report", async () => {
    await splitStep0010();
  });
  it("pulses the central lease while preflight is still running", async () => {
    vi.useFakeTimers();
    const { repo } = await makeRepo();
    setHistoryPath(repo);
    const gate: { entered?: () => void; release?: () => void } = {};
    const entered = new Promise<void>((resolve) => {
      setField(gate, "entered", resolve);
    });
    await splitStep0011(gate, repo, entered);
  });
  splitStep0014();
}

async function splitStep0016(): Promise<void> {
  const { root, repo } = await makeRepo();
  setHistoryPath(repo);
  const io = ioOf();
  const args = scanArgs(repo, join(root, "hinted-report"));
  const code = await runScanCommand({ ...args, flags: { ...args.flags, streams: ["pi"] } }, io);
  expect(code).toBe(2);
  const lines = io.stderr.join("").trimEnd().split("\n");
  expect(lines.at(-1)).toContain("--streams oss");
  expect(lines.slice(0, -1).join("\n")).toContain("providerId, apiKeyEnv, modelId");
}

function splitStep0017(): void {
  it("prints the --streams oss hint after the preflight issues", async () => {
    await splitStep0016();
  });
  it("refuses a held central lock before creating the report or detectors", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const lockOwner = openHistory(historyPath.value);
    await splitStep0005(lockOwner, root, repo);
  });
  splitStep0015();
}
