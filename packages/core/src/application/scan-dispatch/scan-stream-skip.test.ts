// Per-stream skip at the runScan level: a skipped stream short-circuits
// to `skipped` before any semaphore or detector call, leaves no resume
// keys behind, and never holds back the other streams.

import { describe, expect, it, vi } from "vitest";

import type { Detector, DetectorInput, DetectorResult } from "../ports/detector.port.js";
import { type Collector, createCollector } from "../scan-orchestrator/scan-orchestrator.fixture.js";
import type {
  GroupCompleted,
  ScanConfig,
  ScanDeps,
} from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss", "pi"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const entry = (path: string) => ({
  path,
  absPath: `/repo/${path}`,
  mode: 0o10_0644,
});

const itemOf = (path: string, text: string) => ({
  path,
  absPath: `/repo/${path}`,
  sha256: path,
  sizeBytes: text.length,
  text,
});

const okDetector = (id: Detector["id"], calls: Collector<string>): Detector => ({
  id,
  version: `${id}@test`,
  scan: (input: DetectorInput) => {
    calls.add(input.item.path);
    return Promise.resolve({ status: "ok", findings: [] });
  },
});

const depsFor = (
  paths: readonly string[],
  detectors: readonly Detector[],
  over: Partial<ScanDeps> = {},
): { deps: ScanDeps; events: Collector<GroupCompleted> } => {
  const events = createCollector<GroupCompleted>();
  const deps: ScanDeps = {
    detectors,
    discovery: { list: () => Promise.resolve(paths.map(entry)) },
    fileSource: {
      read: (e) =>
        Promise.resolve({
          ok: true,
          item: itemOf(e.path, "safe text"),
        } as const),
    },
    cache: {
      get: () => undefined,
      set: () => undefined,
      flush: () => Promise.resolve(),
    },
    now: () => 0,
    monotonicNow: () => 0,
    onGroupCompleted: (event) => {
      events.add(event);
    },
    ...over,
  };
  return { deps, events };
};

interface PreSkipOutcome {
  readonly outcome: Awaited<ReturnType<typeof runScan>>;
  readonly events: Collector<GroupCompleted>;
  readonly ossCalls: Collector<string>;
  readonly piCalls: Collector<string>;
}

const expectPreSkipped = (input: PreSkipOutcome): void => {
  expect(input.outcome.status).toBe("completed");
  expect(input.outcome.coverage.oss).toEqual({ checked: 2, skipped: 0, errors: 0 });
  expect(input.outcome.coverage.pi).toEqual({ checked: 0, skipped: 2, errors: 0 });
  expect(input.piCalls.items()).toEqual([]);
  expect(input.ossCalls.items()).toHaveLength(2);
  input.events.items().forEach((event) => {
    expect(event.resumeKeys.filter((key) => key.endsWith("|pi"))).toEqual([]);
  });
  const pending = input.events.items().filter((event) => event.scan.piStatus === undefined);
  expect(pending).toHaveLength(2);
  pending.forEach((event) => {
    expect(event.scan.perStream.get("pi")).toBe("skipped");
  });
  const merged = input.events.items().filter((event) => event.scan.piStatus === "technical-skip");
  expect(merged).toHaveLength(2);
  merged.forEach((event) => {
    expect(event.scan.perStream.get("pi")).toBe("skipped");
    expect(event.scan.perStream.get("oss")).toBe("checked");
  });
};

const preSkippedTest = async (): Promise<void> => {
  const ossCalls = createCollector<string>();
  const piCalls = createCollector<string>();
  const { deps, events } = depsFor(
    ["a.ts", "b.ts"],
    [okDetector("oss", ossCalls), okDetector("pi", piCalls)],
  );
  const outcome = await runScan(BASE_CONFIG, {
    ...deps,
    streamSkip: { isSkipped: (id) => id === "pi" },
  });
  expectPreSkipped({ outcome, events, ossCalls, piCalls });
};

describe("stream skip", () => {
  it("short-circuits a pre-skipped stream without resume keys", preSkippedTest);
});

const waitForAbort = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve();
    else
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true },
      );
  });

const gatedOss = (
  ossCalls: Collector<string>,
  gate: PromiseWithResolvers<undefined>,
): Detector => ({
  id: "oss",
  version: "oss@test",
  scan: async (input: DetectorInput): Promise<DetectorResult> => {
    ossCalls.add(input.item.path);
    await Promise.race([gate.promise, waitForAbort(input.signal)]);
    return input.signal.aborted
      ? { status: "error", code: "stop-observed" }
      : { status: "ok", findings: [] };
  },
});

const inFlightAbortTest = async (): Promise<void> => {
  const ossCalls = createCollector<string>();
  const ossGate = Promise.withResolvers<undefined>();
  const oss = gatedOss(ossCalls, ossGate);
  const piCalls = createCollector<string>();
  const { deps, events } = depsFor(["a.ts"], [oss, okDetector("pi", piCalls)]);
  const streamCtl = new AbortController();
  const outcomePromise = runScan(BASE_CONFIG, {
    ...deps,
    streamSkip: {
      isSkipped: (id) => id === "oss" && streamCtl.signal.aborted,
      signalFor: (id) => (id === "oss" ? streamCtl.signal : undefined),
    },
  });
  await vi.waitFor(() => {
    expect(ossCalls.items()).toHaveLength(1);
  });
  streamCtl.abort();
  ossGate.resolve(undefined);
  const outcome = await outcomePromise;
  expect(outcome.status).toBe("completed");
  expect(outcome.coverage.oss).toEqual({ checked: 0, skipped: 1, errors: 0 });
  expect(outcome.coverage.pi.checked).toBe(1);
  expect(events.items()[0]?.interruptedStreams).toEqual(["oss"]);
};

describe("stream skip (part 2)", () => {
  it("converts an in-flight error to skipped when the stream aborts", inFlightAbortTest);
});

const routineSkipDetector = (calls: Collector<string>): Detector => ({
  id: "agw",
  version: "agw@test",
  scan: () => {
    calls.add("routine");
    return Promise.resolve({ status: "skipped", reason: "detector-limit" });
  },
});

const stopDeps = (control: AbortController, runStop: boolean): Partial<ScanDeps> =>
  runStop
    ? { signal: control.signal }
    : {
        streamSkip: {
          isSkipped: (id) => id === "oss" && control.signal.aborted,
          signalFor: (id) => (id === "oss" ? control.signal : undefined),
        },
      };

it.each([false, true])(
  "does not attribute a routine skip to a later stop (run stop: %s)",
  async (runStop) => {
    const calls = createCollector<string>();
    const gate = Promise.withResolvers<undefined>();
    const { deps, events } = depsFor(["a.ts"], [gatedOss(calls, gate), routineSkipDetector(calls)]);
    const control = new AbortController();
    const running = runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw"] },
      {
        ...deps,
        ...stopDeps(control, runStop),
      },
    );
    await vi.waitFor(() => {
      expect(calls.items()).toContain("routine");
      expect(calls.items()).toContain("a.ts");
    });
    control.abort();
    gate.resolve(undefined);
    await running;
    expect(events.items()[0]?.scan.perStream).toEqual(
      new Map([
        ["oss", "skipped"],
        ["agw", "skipped"],
      ]),
    );
    expect(events.items()[0]?.interruptedStreams).toEqual(["oss"]);
  },
);
