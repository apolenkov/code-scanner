// Per-stream skip at the runScan level: a skipped stream short-circuits
// to `skipped` before any semaphore or detector call, leaves no resume
// keys behind, and never holds back the other streams.

import { describe, expect, it } from "vitest";

import type {
  Detector,
  DetectorInput,
  DetectorResult,
} from "./detector.port.js";
import type {
  GroupCompleted,
  ScanConfig,
  ScanDeps,
} from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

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

const okDetector = (id: Detector["id"], calls: string[]): Detector => ({
  id,
  version: `${id}@test`,
  scan: (input: DetectorInput) => {
    calls.push(input.item.path);
    return Promise.resolve({ status: "ok", findings: [] });
  },
});

const depsFor = (
  paths: readonly string[],
  detectors: readonly Detector[],
  over: Partial<ScanDeps> = {},
): { deps: ScanDeps; events: GroupCompleted[] } => {
  const events: GroupCompleted[] = [];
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
    onGroupCompleted: (event) => events.push(event),
    ...over,
  };
  return { deps, events };
};

describe("stream skip", () => {
  it("short-circuits a pre-skipped stream without resume keys", async () => {
    const ossCalls: string[] = [];
    const piCalls: string[] = [];
    const { deps, events } = depsFor(
      ["a.ts", "b.ts"],
      [okDetector("oss", ossCalls), okDetector("pi", piCalls)],
    );
    const outcome = await runScan(BASE_CONFIG, {
      ...deps,
      streamSkip: { isSkipped: (id) => id === "pi" },
    });
    expect(outcome.status).toBe("completed");
    expect(outcome.coverage.oss).toEqual({
      checked: 2,
      skipped: 0,
      errors: 0,
    });
    expect(outcome.coverage.pi).toEqual({
      checked: 0,
      skipped: 2,
      errors: 0,
    });
    expect(piCalls).toEqual([]);
    expect(ossCalls).toHaveLength(2);
    for (const event of events) {
      expect(event.resumeKeys.filter((key) => key.endsWith("|pi"))).toEqual([]);
    }
    const merged = events.filter((event) => event.scan.perStream.has("pi"));
    expect(merged).toHaveLength(2);
    for (const event of merged) {
      expect(event.scan.perStream.get("pi")).toBe("skipped");
      expect(event.scan.perStream.get("oss")).toBe("checked");
    }
  });

  it("converts an in-flight error to skipped when the stream aborts", async () => {
    const ossCalls: string[] = [];
    let releaseOss!: () => void;
    const ossGate = new Promise<void>((resolve) => {
      releaseOss = resolve;
    });
    const aborted = (signal: AbortSignal): Promise<void> =>
      new Promise((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    const oss: Detector = {
      id: "oss",
      version: "oss@test",
      scan: async (input: DetectorInput): Promise<DetectorResult> => {
        ossCalls.push(input.item.path);
        await Promise.race([ossGate, aborted(input.signal)]);
        return input.signal.aborted
          ? { status: "error", code: "stop-observed" }
          : { status: "ok", findings: [] };
      },
    };
    const piCalls: string[] = [];
    const { deps } = depsFor(["a.ts"], [oss, okDetector("pi", piCalls)]);
    const streamCtl = new AbortController();
    const outcomePromise = runScan(BASE_CONFIG, {
      ...deps,
      streamSkip: {
        isSkipped: (id) => id === "oss" && streamCtl.signal.aborted,
        signalFor: (id) => (id === "oss" ? streamCtl.signal : undefined),
      },
    });
    while (ossCalls.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    streamCtl.abort();
    releaseOss();
    const outcome = await outcomePromise;
    expect(outcome.status).toBe("completed");
    expect(outcome.coverage.oss).toEqual({
      checked: 0,
      skipped: 1,
      errors: 0,
    });
    expect(outcome.coverage.pi.checked).toBe(1);
  });
});
