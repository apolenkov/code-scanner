import { describe, expect, it, vi } from "vitest";

import type { FileVerdict, RawFindingInput, StoredDetectorResult } from "../../index.js";
import type { CacheStore } from "../ports/cache.port.js";
import type { Detector } from "../ports/detector.port.js";
import { createStateCell } from "../shared/state-cell.js";
import {
  BASE_CONFIG,
  type Collector,
  createCollector,
  depsFor,
  detectorStub,
  entry,
  fileItem,
  okResult,
  rawFinding,
} from "./scan-orchestrator.fixture.js";
import type { GroupCompleted, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

const storedCache = (
  cell: ReturnType<typeof createStateCell<ReadonlyMap<string, StoredDetectorResult>>>,
): CacheStore => ({
  get: (key) => cell.get().get(key),
  set: (key, result) => {
    cell.set(new Map([...cell.get(), [key, result]]));
  },
  flush: () => Promise.resolve(),
});

interface ExcerptRequest {
  readonly files: ReadonlyMap<string, { text: string }>;
  readonly oss: Detector;
  readonly cache: CacheStore;
  readonly configHash: string;
  readonly maskEdge?: 0 | 1 | 2;
}

const excerptAt = async (request: ExcerptRequest): Promise<string | undefined> => {
  const outcome = await runScan(
    {
      ...BASE_CONFIG,
      streams: ["oss"],
      configHash: request.configHash,
      ...(request.maskEdge === undefined ? {} : { maskEdge: request.maskEdge }),
    },
    depsFor(request.files, [request.oss], request.cache),
  );
  return outcome.findings[0]?.excerpt;
};

const cacheBypassTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "t" }]]);
  const getSpy = vi.fn(() => undefined);
  const setSpy = vi.fn();
  const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
  const cache: CacheStore = {
    get: getSpy,
    set: setSpy,
    flush: () => Promise.resolve(),
  };
  await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [oss], cache));
  expect(getSpy).toHaveBeenCalledTimes(1);
  expect(setSpy).toHaveBeenCalledTimes(1);

  // reveal=true MUST bypass the store — the orchestrator resolves it
  // internally; an incorrectly wired composer cannot poison the cache.
  getSpy.mockClear();
  setSpy.mockClear();
  await runScan({ ...BASE_CONFIG, streams: ["oss"], reveal: true }, depsFor(files, [oss], cache));
  expect(getSpy).not.toHaveBeenCalled();
  expect(setSpy).not.toHaveBeenCalled();
  // cacheEnabled=false → same structural bypass.
  await runScan(
    { ...BASE_CONFIG, streams: ["oss"], cacheEnabled: false },
    depsFor(files, [oss], cache),
  );
  expect(getSpy).not.toHaveBeenCalled();
  expect(setSpy).not.toHaveBeenCalled();
};

describe("runScan", () => {
  it(
    "a normal run writes to the cache; reveal substitutes the null store internally",
    cacheBypassTest,
  );
});

const maskWidthTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "t" }]]);
  const raw: RawFindingInput = {
    ...rawFinding("internal-domain", 1, "oss@test"),
    excerpt: "super-secret-token-value",
  };
  const oss = detectorStub("oss", () => okResult([raw]));
  // The cache key carries the config hash, as in the real composition.
  const stored = createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map());
  const cache = storedCache(stored);
  expect(await excerptAt({ files, oss, cache, configHash: "h-default" })).toBe("su…ue [24]");
  expect(await excerptAt({ files, oss, cache, configHash: "h-zero", maskEdge: 0 })).toBe("… [24]");
  expect(await excerptAt({ files, oss, cache, configHash: "h-one", maskEdge: 1 })).toBe("s…e [24]");
  // Each width computed its own result: the detector ran for each hash.
  expect(oss.calls).toHaveLength(3);
  // A repeat of every width replays its own cached excerpt, not another's.
  expect(await excerptAt({ files, oss, cache, configHash: "h-default" })).toBe("su…ue [24]");
  expect(await excerptAt({ files, oss, cache, configHash: "h-zero", maskEdge: 0 })).toBe("… [24]");
  expect(await excerptAt({ files, oss, cache, configHash: "h-one", maskEdge: 1 })).toBe("s…e [24]");
  expect(oss.calls).toHaveLength(3);
  // Nothing in the stored rows carries the plaintext value.
  expect(JSON.stringify([...stored.get().values()])).not.toContain("secret-token");
};

describe("runScan (part 2)", () => {
  it(
    "masks excerpts at the configured width and never replays another width from the cache",
    maskWidthTest,
  );
});

const skippedFilesTest = async (): Promise<void> => {
  const files = new Map([["link.ts", { text: "x" }]]);
  const deps = depsFor(files, [detectorStub("oss", () => okResult([]))]);
  const symlinkDeps: ScanDeps = {
    ...deps,
    discovery: { list: () => Promise.resolve([entry("link.ts", 0o12_0000)]) },
  };
  const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, symlinkDeps);
  expect(out.files[0]).toMatchObject({
    verdict: "skipped",
    reason: "symlink",
  });
  expect(out.coverage.oss.skipped).toBe(1);
};

describe("runScan (part 3)", () => {
  it("skipped files are marked with a reason and streams never see them", skippedFilesTest);
});

const readPhaseDeps = (
  oss: ReturnType<typeof detectorStub>,
  readVerdicts: Collector<readonly FileVerdict[]>,
  completed: Collector<GroupCompleted>,
): ScanDeps => ({
  ...depsFor(new Map([["ok.ts", { text: "x" }]]), [oss]),
  discovery: {
    list: () => Promise.resolve([entry("gone.txt"), entry("link.ts", 0o12_0000), entry("ok.ts")]),
  },
  fileSource: {
    read: (e) => {
      if (e.path === "gone.txt") {
        return Promise.resolve({
          ok: false,
          error: { code: "file-read-failed", message: "denied" },
        } as const);
      }
      if (e.mode === 0o12_0000) {
        return Promise.resolve({ ok: false, reason: "symlink" } as const);
      }
      return Promise.resolve({ ok: true, item: fileItem(e.path, "x") } as const);
    },
  },
  onReadPhaseVerdicts: (files) => {
    readVerdicts.add(files);
  },
  onGroupCompleted: (g) => {
    completed.add(g);
  },
});

const readPhaseVerdictsTest = async (): Promise<void> => {
  const oss = detectorStub("oss", () => okResult([]));
  const readVerdicts = createCollector<readonly FileVerdict[]>();
  const completed = createCollector<GroupCompleted>();
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    readPhaseDeps(oss, readVerdicts, completed),
  );

  // One batch after the read phase: exactly the files that never
  // formed a group — the report's files[] carries them, so the
  // history writer needs them too.
  expect(readVerdicts.items()).toEqual([
    [
      {
        path: "gone.txt",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
      },
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
      },
    ],
  ]);
  // Rejected files never became groups: no detector call, no
  // group-completed event, no resume keys.
  expect(oss.calls).toEqual(["ok.ts"]);
  expect(completed.items().map((g) => g.paths)).toEqual([["ok.ts"]]);
  expect(out.files.map((f) => f.path)).toEqual(["gone.txt", "link.ts", "ok.ts"]);
};

describe("runScan (part 4)", () => {
  it(
    "emits read-phase verdicts once — rejected files never reach detectors",
    readPhaseVerdictsTest,
  );
});

const throwingSourceTest = async (): Promise<void> => {
  const oss = detectorStub("oss", () => okResult([]));
  const base = depsFor(
    new Map([
      ["bad.ts", { text: "x" }],
      ["ok.ts", { text: "y" }],
    ]),
    [oss],
  );
  const deps: ScanDeps = {
    ...base,
    fileSource: {
      read: (e) => {
        if (e.path === "bad.ts") throw new Error("adapter exploded");
        return base.fileSource.read(e, {
          rootDir: "/repo",
          maxFileBytes: 1_048_576,
        });
      },
    },
  };

  // The port contract returns results instead of throwing, but an injected
  // adapter may still throw: one bad read must not abort the whole phase.
  const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps);
  expect(out.files.find((f) => f.path === "bad.ts")).toMatchObject({
    verdict: "error",
    code: "file-read-failed",
  });
  expect(out.files.find((f) => f.path === "ok.ts")?.verdict).toBe("clean");
};

describe("runScan (part 5)", () => {
  it("a throwing file source becomes that file's error verdict", throwingSourceTest);
});

const recordingTimer = () => {
  const cancelled = createStateCell<readonly number[]>([]);
  const setTimer = (_fn: () => void, ms: number): (() => void) => {
    return () => {
      cancelled.set([...cancelled.get(), ms]);
    };
  };
  return { cancelled, setTimer };
};

const disposeOnMisconfigurationTest = async (): Promise<void> => {
  const { cancelled, setTimer } = recordingTimer();
  const deps: ScanDeps = {
    ...depsFor(new Map([["a.ts", { text: "x" }]]), []),
    deadline: { at: 5000, graceMs: 50 },
    setTimer,
  };
  // openRun arms the timer before validating streams and runs outside
  // runScan's try/finally, so this throw must still dispose the controller.
  await expect(runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps)).rejects.toThrow();
  expect(cancelled.get()).toEqual([5000]);
};

describe("runScan (part 6)", () => {
  it(
    "a misconfigured stream disposes the stop controller before throwing",
    disposeOnMisconfigurationTest,
  );
});

const disposeOnSinkThrowTest = async (): Promise<void> => {
  const { cancelled, setTimer } = recordingTimer();
  const oss = detectorStub("oss", () => okResult([]));
  const deps: ScanDeps = {
    ...depsFor(new Map([["a.ts", { text: "x" }]]), [oss]),
    deadline: { at: 5000, graceMs: 50 },
    setTimer,
    onReadPhaseVerdicts: () => {
      throw new Error("history write failed");
    },
  };
  await expect(runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps)).rejects.toThrow(
    "history write failed",
  );
  expect(cancelled.get()).toEqual([5000]);
  // The throw lands before the group fanout — nothing is dispatched.
  expect(oss.calls).toEqual([]);
};

describe("runScan (part 7)", () => {
  it("a throwing onReadPhaseVerdicts still disposes the stop controller", disposeOnSinkThrowTest);
});

it("replays safe warnings on a cache hit", async () => {
  const cache = storedCache(createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map()));
  const oss = detectorStub("oss", () => ({
    ...okResult([]),
    diagnostics: [{ code: "oss-gitleaks-incomplete", message: "private" }],
  }));
  const scan = () =>
    runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(new Map([["a.ts", { text: "t" }]]), [oss], cache),
    );
  const first = await scan();
  expect(first.diagnostics).toHaveLength(1);
  expect((await scan()).diagnostics).toEqual(first.diagnostics);
});

it("discloses missing warning history on legacy cache hits", async () => {
  const cache: CacheStore = {
    get: () => ({ findings: [] }),
    set: vi.fn(),
    flush: () => Promise.resolve(),
  };
  const oss = detectorStub("oss", () => okResult([]));
  const result = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    depsFor(new Map([["old.ts", { text: "t" }]]), [oss], cache),
  );
  expect(result.diagnostics).toContainEqual(
    expect.objectContaining({ code: "cache-warnings-unavailable" }),
  );
});

it("leaves legacy warnings behind after one scan with a new detector version", async () => {
  const stored = createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map());
  const cache = storedCache(stored);
  const oss = detectorStub("oss", () => okResult([]));
  const scan = (version: string) =>
    runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(new Map([["a.ts", { text: "t" }]]), [{ ...oss, version }], cache),
    );
  await scan("oss@0.5.3");
  stored.set(new Map([...stored.get().keys()].map((key) => [key, { findings: [] }])));
  expect((await scan("oss@0.5.3")).diagnostics).toContainEqual(
    expect.objectContaining({ code: "cache-warnings-unavailable" }),
  );
  expect((await scan("oss@0.5.4")).diagnostics).toEqual([]);
  expect((await scan("oss@0.5.4")).diagnostics).toEqual([]);
  expect(oss.calls).toEqual(["a.ts", "a.ts"]);
});
