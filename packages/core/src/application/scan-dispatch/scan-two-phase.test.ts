// Two-phase dispatch (spec scan-orchestration-pi): the other streams run first,
// then Pi takes every eligible group, capped by `piMaxFiles` and stopped
// together with the run.

import { describe, expect, it } from "vitest";

import type { Detector, DetectorResult, RawFindingInput } from "../../index.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../shared/state-cell.js";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["pi"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const fileItem = (path: string, text: string) => ({
  path,
  absPath: `/repo/${path}`,
  sha256: `sha-${path}`,
  sizeBytes: text.length,
  text,
});

const depsFor = (paths: readonly string[], detectors: readonly Detector[]): ScanDeps => ({
  detectors,
  discovery: {
    list: () =>
      Promise.resolve(
        paths.map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
        })),
      ),
  },
  fileSource: {
    read: (entry) =>
      Promise.resolve({
        ok: true,
        item: fileItem(entry.path, `text of ${entry.path}`),
      } as const),
  },
  cache: {
    get: () => undefined,
    set: () => undefined,
    flush: () => Promise.resolve(),
  },
  now: () => 0,
  monotonicNow: () => 0,
});

const detectorStub = (
  id: Detector["id"],
  behavior: (path: string) => DetectorResult,
): Detector & { readonly calls: readonly string[] } => {
  const calls = createStateCell<readonly string[]>([]);
  return {
    id,
    version: `${id}@test`,
    get calls(): readonly string[] {
      return calls.get();
    },
    scan: (input) => {
      calls.set([...calls.get(), input.item.path]);
      return Promise.resolve(behavior(input.item.path));
    },
  };
};

const rawFinding = (kind: RawFindingInput["kind"]): RawFindingInput => ({
  kind,
  span: { startLine: 1, endLine: 1 },
  excerpt: "secret",
  confidence: "medium",
  detectorVersion: "oss@test",
});

const clean = (): DetectorResult => ({ status: "ok", findings: [] });

describe("Pi selection in the two-phase dispatch", () => {
  it("sends every eligible group to Pi", async () => {
    const pi = detectorStub("pi", clean);
    const outcome = await runScan(BASE_CONFIG, depsFor(["a.ts", "b.ts"], [pi]));
    expect(pi.calls).toEqual(["a.ts", "b.ts"]);
    expect(outcome.files.map(({ piStatus }) => piStatus)).toEqual(["checked", "checked"]);
    expect(outcome.piCoverage).toMatchObject({ notSelected: 0 });
  });
});

describe("Pi selection in the two-phase dispatch (part 2)", () => {
  it("applies the Pi cap in canonical path order", async () => {
    const pi = detectorStub("pi", clean);
    const outcome = await runScan(
      { ...BASE_CONFIG, piMaxFiles: 1 },
      depsFor(["b.ts", "a.ts"], [pi]),
    );
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.files.find((file) => file.path === "b.ts")).toMatchObject({
      verdict: "skipped",
      piStatus: "technical-skip",
      piReason: "pi-file-cap",
      piSelectionReason: "full-mode",
    });
    expect(outcome.piCoverage).toMatchObject({
      eligible: 2,
      selected: 2,
      checked: 1,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 1,
    });
  });
});

describe("Pi selection in the two-phase dispatch (part 2) (part 2)", () => {
  it("sends a group a first stage already flagged to Pi as well", async () => {
    const oss = detectorStub("oss", () => ({
      status: "ok",
      findings: [rawFinding("internal-domain")],
    }));
    const pi = detectorStub("pi", clean);
    const outcome = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"] },
      depsFor(["a.ts"], [oss, pi]),
    );
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.files[0]).toMatchObject({
      verdict: "flagged",
      piStatus: "checked",
      piSelectionReason: "full-mode",
    });
  });
});

describe("Pi selection in the two-phase dispatch (part 2) (part 2) — extra", () => {
  it("sends a dedupe group to Pi once, by its canonical path", async () => {
    const pi = detectorStub("pi", clean);
    const outcome = await runScan(BASE_CONFIG, {
      ...depsFor(["a.ts", "b.ts"], [pi]),
      // The same content under two paths: one dedupe group.
      fileSource: {
        read: (entry) =>
          Promise.resolve({
            ok: true,
            item: { ...fileItem(entry.path, "same text"), sha256: "same-sha" },
          } as const),
      },
    });
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.piCoverage).toMatchObject({ eligible: 2, selected: 2 });
  });
});

const waitingOss = (
  entered: PromiseWithResolvers<AbortSignal | undefined>,
  released: PromiseWithResolvers<DetectorResult>,
): Detector => ({
  id: "oss",
  version: "oss@test",
  scan: (input) => {
    entered.resolve(input.signal);
    return released.promise;
  },
});

const startDeadlineScan = (): {
  readonly pi: ReturnType<typeof detectorStub>;
  readonly entered: PromiseWithResolvers<AbortSignal | undefined>;
  readonly released: PromiseWithResolvers<DetectorResult>;
  readonly timers: ReturnType<typeof createStateCell<readonly (() => void)[]>>;
  readonly run: ReturnType<typeof runScan>;
} => {
  const pi = detectorStub("pi", clean);
  const entered = Promise.withResolvers<AbortSignal | undefined>();
  const released = Promise.withResolvers<DetectorResult>();
  const timers = createStateCell<readonly (() => void)[]>([]);
  const oss = waitingOss(entered, released);
  const run = runScan(
    { ...BASE_CONFIG, streams: ["oss", "pi"] },
    {
      ...depsFor(["a.ts"], [oss, pi]),
      deadline: { at: 100, graceMs: 0 },
      setTimer: (fn) => {
        timers.set([...timers.get(), fn]);
        return () => undefined;
      },
    },
  );
  return { pi, entered, released, timers, run };
};

const deadlineStartsNoPiTest = async (): Promise<void> => {
  const { pi, entered, released, timers, run } = startDeadlineScan();
  const signal = await entered.promise;
  try {
    timers.get()[0]?.();
    expect(signal?.aborted).toBe(true);
  } finally {
    released.resolve(clean());
  }
  const outcome = await run;
  expect(outcome.status).toBe("stopped-deadline");
  expect(pi.calls).toEqual([]);
};

describe("Pi selection in the two-phase dispatch (part 3)", () => {
  it("starts no Pi call when the deadline cancels the first stage", deadlineStartsNoPiTest);
});
