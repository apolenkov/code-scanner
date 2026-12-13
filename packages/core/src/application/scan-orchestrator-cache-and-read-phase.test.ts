import { describe, expect, it, vi } from "vitest";

import type {
  FileVerdict,
  RawFindingInput,
  StoredDetectorResult,
} from "../index.js";
import type { CacheStore } from "./cache.port.js";
import {
  BASE_CONFIG,
  depsFor,
  detectorStub,
  entry,
  fileItem,
  okResult,
  rawFinding,
} from "./scan-orchestrator.fixture.js";
import type { GroupCompleted, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

describe("runScan", () => {
  it("a normal run writes to the cache; reveal substitutes the null store internally", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const getSpy = vi.fn(() => undefined);
    const setSpy = vi.fn();
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const cache: CacheStore = {
      get: getSpy,
      set: setSpy,
      flush: () => Promise.resolve(),
    };
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss], cache),
    );
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledTimes(1);

    // reveal=true MUST bypass the store — the orchestrator resolves it
    // internally; a mis-wired composer cannot poison the cache.
    getSpy.mockClear();
    setSpy.mockClear();
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], reveal: true },
      depsFor(files, [oss], cache),
    );
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    // cacheEnabled=false → same structural bypass.
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], cacheEnabled: false },
      depsFor(files, [oss], cache),
    );
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("masks excerpts at the configured width and never replays another width from the cache", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const raw: RawFindingInput = {
      ...rawFinding("internal-domain", 1, "oss@test"),
      excerpt: "super-secret-token-value",
    };
    const oss = detectorStub("oss", () => okResult([raw]));
    // The cache key carries the config hash, as in the real composition.
    const stored = new Map<string, StoredDetectorResult>();
    const cache: CacheStore = {
      get: (key) => stored.get(key),
      set: (key, result) => {
        stored.set(key, result);
      },
      flush: () => Promise.resolve(),
    };
    const excerptAt = async (
      configHash: string,
      maskEdge?: 0 | 1 | 2,
    ): Promise<string | undefined> => {
      const outcome = await runScan(
        {
          ...BASE_CONFIG,
          streams: ["oss"],
          configHash,
          ...(maskEdge === undefined ? {} : { maskEdge }),
        },
        depsFor(files, [oss], cache),
      );
      return outcome.findings[0]?.excerpt;
    };

    expect(await excerptAt("h-default")).toBe("su…ue [24]");
    expect(await excerptAt("h-zero", 0)).toBe("… [24]");
    expect(await excerptAt("h-one", 1)).toBe("s…e [24]");
    // Each width computed its own result: the detector ran for each hash.
    expect(oss.calls).toHaveLength(3);
    // A repeat of every width replays its own cached excerpt, not another's.
    expect(await excerptAt("h-default")).toBe("su…ue [24]");
    expect(await excerptAt("h-zero", 0)).toBe("… [24]");
    expect(await excerptAt("h-one", 1)).toBe("s…e [24]");
    expect(oss.calls).toHaveLength(3);
    // Nothing in the stored rows carries the plaintext value.
    expect(JSON.stringify([...stored.values()])).not.toContain("secret-token");
  });

  it("skipped files are marked with a reason and streams never see them", async () => {
    const files = new Map([["link.ts", { text: "x" }]]);
    const deps = depsFor(files, [detectorStub("oss", () => okResult([]))]);
    const symlinkDeps: ScanDeps = {
      ...deps,
      discovery: { list: () => Promise.resolve([entry("link.ts", 0o12_0000)]) },
    };
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      symlinkDeps,
    );
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "symlink",
    });
    expect(out.coverage.oss.skipped).toBe(1);
  });

  it("emits read-phase verdicts once — rejected files never reach detectors", async () => {
    const oss = detectorStub("oss", () => okResult([]));
    const readVerdicts: (readonly FileVerdict[])[] = [];
    const completed: GroupCompleted[] = [];
    const deps: ScanDeps = {
      ...depsFor(new Map([["ok.ts", { text: "x" }]]), [oss]),
      discovery: {
        list: () =>
          Promise.resolve([
            entry("gone.txt"),
            entry("link.ts", 0o12_0000),
            entry("ok.ts"),
          ]),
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
          return Promise.resolve({
            ok: true,
            item: fileItem(e.path, "x"),
          } as const);
        },
      },
      onReadPhaseVerdicts: (files) => readVerdicts.push(files),
      onGroupCompleted: (g) => completed.push(g),
    };
    const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps);

    // One batch after the read phase: exactly the files that never
    // formed a group — the report's files[] carries them, so the
    // history writer needs them too.
    expect(readVerdicts).toEqual([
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
    expect(completed.map((g) => g.paths)).toEqual([["ok.ts"]]);
    expect(out.files.map((f) => f.path)).toEqual([
      "gone.txt",
      "link.ts",
      "ok.ts",
    ]);
  });

  it("a throwing file source becomes that file's error verdict", async () => {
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
  });

  it("a misconfigured stream disposes the stop controller before throwing", async () => {
    const cancelled: number[] = [];
    const setTimer = (_fn: () => void, ms: number): (() => void) => {
      return () => {
        cancelled.push(ms);
      };
    };
    const deps: ScanDeps = {
      ...depsFor(new Map([["a.ts", { text: "x" }]]), []),
      deadline: { at: 5000, graceMs: 50 },
      setTimer,
    };
    // openRun arms the timer before validating streams and runs outside
    // runScan's try/finally, so this throw must still dispose the controller.
    await expect(
      runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps),
    ).rejects.toThrow();
    expect(cancelled).toEqual([5000]);
  });

  it("a throwing onReadPhaseVerdicts still disposes the stop controller", async () => {
    const cancelled: number[] = [];
    const setTimer = (_fn: () => void, ms: number): (() => void) => {
      return () => {
        cancelled.push(ms);
      };
    };
    const oss = detectorStub("oss", () => okResult([]));
    const deps: ScanDeps = {
      ...depsFor(new Map([["a.ts", { text: "x" }]]), [oss]),
      deadline: { at: 5000, graceMs: 50 },
      setTimer,
      onReadPhaseVerdicts: () => {
        throw new Error("history write failed");
      },
    };
    await expect(
      runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps),
    ).rejects.toThrow("history write failed");
    expect(cancelled).toEqual([5000]);
    // The throw lands before the group fanout — nothing is dispatched.
    expect(oss.calls).toEqual([]);
  });
});
