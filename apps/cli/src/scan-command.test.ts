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

import { stopState } from "./exit-codes.js";
import { readFullScanMark, writeFullScanMark } from "./pi/full-scan-mark.js";
import { runScanCommand } from "./scan-command.js";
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
} from "./test-utils/scan-command.fixture.js";
import {
  detectorControls,
  historyControls,
  historyPath,
  preflightGate,
} from "./test-utils/scan-command-mocks.fixture.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("./test-utils/scan-command-mocks.fixture.js")).historyMock(
    importOriginal,
  ),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("./test-utils/scan-command-mocks.fixture.js")).detectorsMock(
    importOriginal,
  ),
);
vi.mock("./preflight.js", async (importOriginal) =>
  (await import("./test-utils/scan-command-mocks.fixture.js")).preflightMock(
    importOriginal,
  ),
);
vi.mock("./report-paths.js", async (importOriginal) =>
  (await import("./test-utils/scan-command-mocks.fixture.js")).reportPathsMock(
    importOriginal,
  ),
);
vi.mock("./viewer-template.js", async () =>
  (
    await import("./test-utils/scan-command-mocks.fixture.js")
  ).viewerTemplateMock(),
);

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
