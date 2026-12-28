import { type Detector, type DetectorId, runScan, type ScanConfig } from "@codescan/core";
import { expect, it } from "vitest";

import type { ConsolidatedFileRow } from "../history-store.js";
import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  scanInput,
  tempDir,
} from "../open-history/open-history.fixture.js";

const config: ScanConfig = {
  targetDir: "/repo",
  streams: ["agw", "pi"],
  maxFileBytes: 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: false,
  configHash: "cfg",
};

const failedPi = (withFinding = false) => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["agw", "pi"] }));
  const prior = completedGroup({
    perStream: [
      ["agw", "checked"],
      ["pi", "error"],
    ],
    piStatus: "error",
    piReason: "pi-error",
    errorCode: "pi-error",
    findings: withFinding
      ? [finding({ detectors: ["pi"], kind: "person-name", excerpt: "synthetic-marker" })]
      : [],
    resumeKeys: [],
  });
  store.recordGroup("scan-1", prior);
  return { store, file: prior.scan.group.canonical };
};

const duringGrace = async (last: string) => {
  const { store, file } = failedPi();
  let now = 0;
  const detector = (id: Detector["id"]): Detector => ({
    id,
    version: "1",
    scan: () => {
      if (last === id) now = 200;
      return Promise.resolve({ status: "ok", findings: [] });
    },
  });
  const marks: (readonly DetectorId[] | undefined)[] = [];
  await runScan(config, {
    detectors: [detector("agw"), detector("pi")],
    discovery: { list: () => Promise.resolve([file]) },
    fileSource: {
      read: () => Promise.resolve({ ok: true, item: { ...file, text: "safe input" } }),
    },
    cache: { get: () => undefined, set: () => undefined, flush: () => Promise.resolve() },
    now: () => now,
    monotonicNow: () => now,
    deadline: { at: 100, graceMs: 30_000 },
    setTimer: () => () => undefined,
    onGroupCompleted: (group) => {
      marks.push(group.interruptedStreams);
      store.recordGroup("scan-1", group);
    },
  });
  return { store, marks };
};

it.each(["agw", "pi"])("records Pi correctly when %s finishes during grace", async (last) => {
  const { store, marks } = await duringGrace(last);
  const stopped = last === "agw";
  expect
    .soft(store.files("scan-1")[0])
    .toMatchObject(
      stopped
        ? { verdict: "error", piStatus: "error", piReason: "pi-error" }
        : { verdict: "clean", piStatus: "checked" },
    );
  expect(marks).toEqual(stopped ? [["pi"], ["pi"]] : [undefined, undefined]);
});

const cappedDetectors = (stop: boolean, controller: AbortController): readonly Detector[] => [
  { id: "agw", version: "1", scan: () => Promise.resolve({ status: "ok", findings: [] }) },
  {
    id: "pi",
    version: "1",
    scan: () => {
      if (stop) controller.abort();
      return Promise.resolve({ status: "ok", findings: [] });
    },
  },
];

type CappedFile = ReturnType<typeof failedPi>["file"];
const cappedSource = (file: CappedFile, other: CappedFile) => ({
  read: (item: { readonly path: string }) =>
    Promise.resolve({
      ok: true as const,
      item: { ...(item.path === file.path ? file : other), text: "safe input" },
    }),
});

const withPiCap = async (stop: boolean, changed = false) => {
  const { store, file: original } = failedPi(stop && !changed);
  const file = changed ? { ...original, sha256: "b".repeat(64) } : original;
  const other = { ...file, path: "0.ts", absPath: "/repo/0.ts", sha256: "other-sha" };
  const controller = new AbortController();
  const snapshots: (ConsolidatedFileRow | undefined)[] = [];
  await runScan(
    { ...config, piMaxFiles: 1 },
    {
      detectors: cappedDetectors(stop, controller),
      discovery: { list: () => Promise.resolve([file, other]) },
      fileSource: cappedSource(file, other),
      cache: { get: () => undefined, set: () => undefined, flush: () => Promise.resolve() },
      now: () => 0,
      monotonicNow: () => 0,
      signal: controller.signal,
      onGroupCompleted: (group) => {
        store.recordGroup("scan-1", group);
        if (group.paths.includes(file.path))
          snapshots.push(store.consolidatedFiles("scan-1").find((row) => row.path === file.path));
      },
    },
  );
  return snapshots;
};

it("keeps a prior Pi error through pending emission and a stopped capped scan", async () => {
  const snapshots = await withPiCap(true);
  expect(snapshots).toHaveLength(2);
  for (const row of snapshots) {
    expect(row).toMatchObject({ verdict: "error", piStatus: "error", errorCode: "pi-error" });
    expect(row?.streams.get("pi")).toBe("error");
    expect(row?.findingIds).toEqual(["0123456789abcdef"]);
  }
});

it("records a routine file cap after the pending phase when no stop occurred", async () => {
  const snapshots = await withPiCap(false);
  expect(snapshots).toHaveLength(2);
  expect(snapshots[0]).toMatchObject({ verdict: "error", piStatus: "error" });
  expect(snapshots[1]).toMatchObject({
    verdict: "skipped",
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
  });
});

it("does not inherit a previous Pi error on changed content through a stopped cap", async () => {
  const snapshots = await withPiCap(true, true);
  expect(snapshots).toHaveLength(2);
  expect(snapshots[1]).toMatchObject({
    verdict: "skipped",
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
  });
  expect(snapshots[1]?.errorCode).toBeUndefined();
});
