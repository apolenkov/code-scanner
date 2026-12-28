import { type Detector, type DetectorId, runScan, type ScanConfig } from "@codescan/core";
import { expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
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

const failedPi = () => {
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
