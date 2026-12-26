import { readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import { setField } from "../test-utils/scan/mutable-fixture.js";
import {
  cleanupFixtures,
  ioOf,
  makeRepo,
  REAL_SCAN_TIMEOUT_MS,
  scanArgs,
  setHistoryPath,
} from "../test-utils/scan/scan-command.fixture.js";
import {
  detectorControls,
  historyControls,
  historyPath,
  preflightGate,
} from "../test-utils/scan/scan-command-mocks.fixture.js";
import { openHistory, runScanCommand } from "../test-utils/scan/scan-command-runtime.fixture.js";

afterEach(cleanupFixtures);

describe("runScanCommand: central history identity", () => {
  it(
    "persists the canonical target when the CLI scans a symlink alias",
    async () => {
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
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: central history location", () => {
  it("uses CODESCAN_HISTORY_PATH and leaves the default database untouched", async () => {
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
  });

  it("rejects the deferred judge config before detector creation", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    await writeScanConfig(repo, { streams: [], judge: "jev" });
    const outDir = join(root, "rejected-report");
    const io = ioOf({ TYPESAFE_API_KEY: "fixture-api-key" });
    await expect(runScanCommand(scanArgs(repo, outDir), io)).resolves.toBe(2);
    expect(io.stderr.join("")).toContain('judge config key "judge": is not a known config key');
    expect(detectorControls.calls).toEqual([]);
    await expect(readFile(join(outDir, "findings.json"))).rejects.toThrow();
  });
});

describe("runScanCommand: judge config rejection", () => {
  it.each(["jev", "off"])(
    "rejects legacy judge config value %s before a scan is recorded",
    async (judge) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      await writeScanConfig(repo, { streams: [], judge });
      const outDir = join(root, "rejected-legacy-report");
      const io = ioOf({ TYPESAFE_API_KEY: "fixture-api-key" });
      await expect(runScanCommand(scanArgs(repo, outDir), io)).resolves.toBe(2);
      expect(io.stderr.join("")).toContain('judge config key "judge": is not a known config key');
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
});

describe("runScanCommand: preflight hints", () => {
  it("reports a missing model address before invoking Pi or starting a scan", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const configPath = join(root, "operator.json");
    const pi = { providerId: "test-provider", apiKeyEnv: "TEST_PI_API_KEY", modelId: "test/model" };
    await writeFile(configPath, JSON.stringify({ schemaVersion: 1, pi }));
    const marker = join(root, "pi.invoked");
    await writeFile(join(root, "pi"), '#!/bin/sh\ntouch "$0.invoked"\n', { mode: 0o700 });
    const args = scanArgs(repo, join(root, "pi-report"));
    const io = ioOf({ PATH: `${root}:/usr/bin:/bin`, TEST_PI_API_KEY: "fixture" });
    const flags = { ...args.flags, streams: ["pi"] };
    expect(await runScanCommand({ ...args, flags, configPath }, io)).toBe(2);
    expect(io.stderr.join("")).toContain("model address is not set");
    expect(io.stderr.join("")).toContain("pi.baseUrl");
    expect(io.stderr.join("")).toContain("--config");
    expect(detectorControls.calls).toEqual([]);
    await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("runScanCommand: local alternative", () => {
  it("prints the --streams oss hint after the preflight issues", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const io = ioOf();
    const args = scanArgs(repo, join(root, "hinted-report"));
    const code = await runScanCommand({ ...args, flags: { ...args.flags, streams: ["pi"] } }, io);
    expect(code).toBe(2);
    const lines = io.stderr.join("").trimEnd().split("\n");
    expect(lines.at(-1)).toContain("--streams oss");
    expect(lines.slice(0, -1).join("\n")).toContain("providerId, apiKeyEnv, modelId");
  });
});

describe("runScanCommand: held central lock", () => {
  it("refuses a held central lock before creating the report or detectors", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const lockOwner = openHistory(historyPath.value);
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
  });
});

describe("runScanCommand: unavailable central history", () => {
  it("refuses unavailable central history before creating the report", async () => {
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
  });
});

describe("runScanCommand: lease heartbeat", () => {
  it("pulses the central lease while preflight is still running", async () => {
    vi.useFakeTimers();
    try {
      const { repo } = await makeRepo();
      setHistoryPath(repo);
      await pulseLeaseDuringPreflight(repo);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("runScanCommand: collision-free scan ids", () => {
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
      assertFirstCollisionRecord(firstOut);

      const secondOut = join(root, "report-second");
      expect(await runScanCommand(scanArgs(repo, secondOut), ioOf())).toBe(0);
      assertUniqueHistoryIds();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("runScanCommand: sink failure cleanup", () => {
  it.each(["central.recordGroup", "report.recordGroup"])(
    "drains and closes after the %s sink fails",
    async (failAt) => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      setField(historyControls, "failAt", failAt);
      const outDir = join(root, `failed-${failAt}`);
      await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
        `injected ${failAt}`,
      );
      expectSinkCleanup(failAt);
      expectFailedSinkStatuses(outDir);
    },
  );
});

const writeScanConfig = async (
  repo: string,
  config: Readonly<Record<string, unknown>>,
): Promise<void> => {
  await writeFile(join(repo, "code-scanner.config.json"), JSON.stringify(config), "utf8");
};

interface PulseGate {
  entered?: () => void;
  release?: () => void;
}

const createPreflightGate = (): {
  gate: PulseGate;
  entered: Promise<void>;
  wait: () => Promise<void>;
} => {
  const gate: PulseGate = {};
  const entered = new Promise<void>((resolve) => {
    setField(gate, "entered", resolve);
  });
  const wait = (): Promise<void> =>
    new Promise<void>((resolve) => {
      setField(gate, "release", resolve);
      gate.entered?.();
    });
  return { gate, entered, wait };
};

const pulseLeaseDuringPreflight = async (repo: string): Promise<void> => {
  const { gate, entered, wait } = createPreflightGate();
  setField(preflightGate, "wait", wait);
  const running = runScanCommand(scanArgs(repo, join(dirname(repo), "pulse-report")), ioOf());
  const reader = await entered.then(() => new DatabaseSync(historyPath.value, { readOnly: true }));
  try {
    await expectLeaseHeartbeat(reader);
  } finally {
    reader.close();
    gate.release?.();
    await running;
    setField(preflightGate, "wait", undefined);
  }
};

const expectLeaseHeartbeat = async (reader: DatabaseSync): Promise<void> => {
  const before = reader.prepare("SELECT scan_id, heartbeat_at FROM run_lock WHERE id = 1").get();
  expect(before).toBeDefined();
  await vi.advanceTimersByTimeAsync(30_000);
  const after = reader.prepare("SELECT heartbeat_at FROM run_lock WHERE id = 1").get();
  expect(Number(after?.heartbeat_at)).toBeGreaterThan(Number(before?.heartbeat_at));
};

const assertFirstCollisionRecord = (firstOut: string): void => {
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
  const centralId = centralScans[0]?.id;
  expect(centralId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  const local = openHistory(join(firstOut, "findings.db"));
  expect(local.getScan(centralId ?? "")?.id).toBe(centralId);
  expect(local.getScan(centralId ?? "")?.summary).toEqual(centralScan?.summary);
  local.close();
  central.close();
};

const assertUniqueHistoryIds = (): void => {
  const latest = openHistory(historyPath.value);
  const ids = latest.listScans({ limit: 10, offset: 0 }).map((scan) => scan.id);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  latest.close();
};

const expectSinkCleanup = (failAt: string): void => {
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
};

const expectFailedSinkStatuses = (outDir: string): void => {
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
};
