import { describe, expect, it, vi } from "vitest";

import type { Detector, FileVerdict } from "../../index.js";
import type { PiCoverageSummary } from "../scan-result/scan-types.js";
import {
  BASE_CONFIG,
  createCollector,
  createPeakTracker,
  depsFor,
  detectorStub,
  entry,
  fileItem,
  okResult,
  rawFinding,
} from "./scan-orchestrator.fixture.js";
import type { ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

/** A content file next to read-phase exclusions: a binary pseudo-group
 * (path-only; scansSkipped detectors may still check it) and a symlink
 * cut before any detector. */
const exclusionDeps = (detectors: readonly Detector[]): ScanDeps => {
  const base = depsFor(
    new Map([
      ["a.ts", { text: "source" }],
      ["link.ts", { text: "target" }],
    ]),
    detectors,
  );
  return {
    ...base,
    discovery: {
      list: () => Promise.resolve([entry("a.ts"), entry("b.bin"), entry("link.ts", 0o12_0000)]),
    },
    fileSource: {
      read: (e, options) =>
        e.path === "b.bin"
          ? Promise.resolve({ ok: false, reason: "binary" } as const)
          : base.fileSource.read(e, options),
    },
  };
};

const EIGHT_FILES = new Map(
  Array.from(
    { length: 8 },
    (_, i) => [`f${String(i)}.ts`, { text: "x" }] as [string, { text: string }],
  ),
);

const sizeSkipDeps = (): ScanDeps => {
  const deps = depsFor(new Map(), []);
  return {
    ...deps,
    discovery: { list: () => Promise.resolve([entry("big.bin"), entry("plain.ts")]) },
    fileSource: {
      read: (e) =>
        e.path === "big.bin"
          ? Promise.resolve({ ok: false as const, reason: "size" as const })
          : Promise.resolve({ ok: true as const, item: fileItem(e.path, "t") }),
    },
  };
};

const EXCLUDED_FILES = [
  {
    path: "b.bin",
    verdict: "skipped",
    reason: "binary",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "file-excluded",
  },
  {
    path: "link.ts",
    verdict: "skipped",
    reason: "symlink",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "file-excluded",
  },
] as const;

const EXCLUDED_PI_COVERAGE: PiCoverageSummary = {
  mode: "full",
  eligible: 1,
  selected: 1,
  checked: 1,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 1,
};

describe("runScan", () => {
  it("piMaxFiles: pi is called exactly N times in sorted order", async () => {
    const files = new Map(
      ["c.ts", "a.ts", "b.ts"].map((p) => [p, { text: p }] as [string, { text: string }]),
    );
    const pi = detectorStub("pi", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"], piMaxFiles: 2 },
      depsFor(files, [pi]),
    );
    expect([...pi.calls].sort((a, b) => a.localeCompare(b))).toEqual(["a.ts", "b.ts"]);
    expect(out.usage.piCalls).toBe(2);
    expect(out.coverage.pi).toEqual({
      checked: 2,
      skipped: 1,
      errors: 0,
    });
    // The capped group stays inside Pi's selection domain: dropping the
    // selection reason would put it in technicalSkipped while leaving it out
    // of selected, breaking `selected = checked + errors + technicalSkipped`.
    const capped = out.files.find((file) => file.path === "c.ts");
    expect(capped?.piStatus).toBe("technical-skip");
    expect(capped?.piReason).toBe("pi-file-cap");
    expect(capped?.piSelectionReason).toBeDefined();
    expect(out.piCoverage).toMatchObject({
      eligible: 3,
      selected: 3,
      checked: 2,
      technicalSkipped: 1,
      notSelected: 0,
    });
  });
});

describe("runScan (part 2)", () => {
  it("pi usage sums across files (a cache-hit is not a call)", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const pi = detectorStub("pi", () => ({
      status: "ok",
      findings: [],
      usage: { input: 10, output: 5 },
    }));
    const out = await runScan({ ...BASE_CONFIG, streams: ["pi"] }, depsFor(files, [pi]));
    expect(out.usage).toEqual({
      piTokens: { input: 10, output: 5 },
      piCalls: 1,
      piAttempts: 1,
    });
  });
});

describe("runScan (part 3)", () => {
  it("per-stream semaphore: max in-flight never exceeds the limit", async () => {
    const files = EIGHT_FILES;
    const active = createPeakTracker();
    const pi: Detector = {
      id: "pi",
      version: "pi@test",
      scan: async () => {
        active.enter();
        await new Promise((r) => setTimeout(r, 5));
        active.leave();
        return okResult([]);
      },
    };
    await runScan(
      {
        ...BASE_CONFIG,
        streams: ["pi"],
        concurrency: { files: 8, agw: 8, pi: 2, oss: 4 },
      },
      depsFor(files, [pi]),
    );
    expect(active.peak()).toBeLessThanOrEqual(2);
    expect(active.peak()).toBeGreaterThan(0);
  });
});

describe("runScan (part 4)", () => {
  it("an enabled stream without a detector → throw (composition error)", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["pi"] },
        depsFor(files, [detectorStub("oss", () => okResult([]))]),
      ),
    ).rejects.toThrow("pi");
  });
});

describe("runScan (part 5)", () => {
  it("a throwing detector → typed error verdict, the run and flush survive", async () => {
    const files = new Map([
      ["bad.ts", { text: "x" }],
      ["good.ts", { text: "y" }],
    ]);
    const flushSpy = vi.fn(() => Promise.resolve());
    const oss = detectorStub("oss", (input) => {
      if (input.item.path === "bad.ts") {
        return Promise.reject(new Error("kaboom"));
      }
      return okResult([]);
    });
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss], {
        get: () => undefined,
        set: () => undefined,
        flush: flushSpy,
      }),
    );
    expect(out.files.find((f) => f.path === "bad.ts")).toMatchObject({
      verdict: "error",
      code: "detector-unhandled",
    });
    expect(out.files.find((f) => f.path === "good.ts")?.verdict).toBe("clean");
    expect(flushSpy).toHaveBeenCalled();
  });
});

describe("runScan (part 6)", () => {
  it("detector status:skipped counts as stream skip, not checked", async () => {
    const files = new Map([["big.ts", { text: "x" }]]);
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const out = await runScan({ ...BASE_CONFIG, streams: ["pi"] }, depsFor(files, [pi]));
    expect(out.coverage.pi).toEqual({ checked: 0, skipped: 1, errors: 0 });
    // A stream that never checked the file grants no "proven clean"
    // (spec finding-model) — the verdict is a generic detector skip.
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
  });
});

describe("runScan (part 7)", () => {
  it("one skipped stream among checked ones still denies clean", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    const oss = detectorStub("oss", () => okResult([]));
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"] },
      depsFor(files, [oss, pi]),
    );
    expect(out.coverage.pi.skipped).toBe(1);
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
  });
  it("usage burned on error paths still lands in the summary", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const pi = detectorStub("pi", () => ({
      status: "error",
      code: "pi-timeout",
      usage: { input: 3, output: 1 },
    }));
    const out = await runScan({ ...BASE_CONFIG, streams: ["pi"] }, depsFor(files, [pi]));
    expect(out.usage.piTokens).toEqual({ input: 3, output: 1 });
  });
});

describe("runScan (part 8)", () => {
  it("skipped(size) files still reach scansSkipped detectors; others skip", async () => {
    const readDeps = sizeSkipDeps();
    const oss = detectorStub(
      "oss",
      (input) =>
        okResult(
          input.item.path === "big.bin" ? [rawFinding("credential-secret", 4, "oss@test")] : [],
        ),
      true,
    );
    const agw = detectorStub("agw", () => okResult([]));
    const pi = detectorStub("pi", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw", "pi"] },
      { ...readDeps, detectors: [oss, agw, pi] },
    );
    // oss saw both paths (incl. the skipped one); agw/pi saw only plain.ts.
    expect([...oss.calls].sort((a, b) => a.localeCompare(b))).toEqual(["big.bin", "plain.ts"]);
    expect(agw.calls).toEqual(["plain.ts"]);
    expect(pi.calls).toEqual(["plain.ts"]);
    expect(out.files.find((f) => f.path === "big.bin")?.verdict).toBe("flagged");
    // The repo-side result on the unread file is reported as a skip.
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 1, errors: 0 });
    expect(out.coverage.agw).toEqual({ checked: 1, skipped: 1, errors: 0 });
  });
});

describe("runScan (part 9)", () => {
  it("determinism: two runs yield identical findings/files order", async () => {
    const files = new Map([
      ["z.ts", { text: "z" }],
      ["m.ts", { text: "m" }],
      ["a.ts", { text: "a" }],
    ]);
    const make = () =>
      detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
    const one = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [make()]));
    const two = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [make()]));
    expect(one.findings.map((f) => f.id)).toEqual(two.findings.map((f) => f.id));
    expect(one.files).toEqual(two.files);
  });
});

describe("runScan (part 10)", () => {
  it("merged finding attributes to every dup path — canonical vs paths[0] order", async () => {
    // Regression: mergeCluster sorts paths by UTF-16 code unit ("Z.ts" first),
    // the dedupe canonical is the UTF-16 code-unit-minimum path ("Z.ts") —
    // keying findingIds by paths[0] used to miss and report clean when
    // the two orders diverged (locale-dependent canonical vs ordinal
    // merge sort).
    const files = new Map([
      ["Z.ts", { text: "same", sha: "same" }],
      ["a.ts", { text: "same", sha: "same" }],
    ]);
    const oss = detectorStub("oss", () => okResult([rawFinding("credential-secret", 1, "oss@1")]));
    const agw = detectorStub("agw", () => okResult([rawFinding("credential-secret", 1, "agw@1")]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw"] },
      depsFor(files, [oss, agw]),
    );
    expect(out.findings).toHaveLength(1);
    const findingId = out.findings[0]?.id;
    ["Z.ts", "a.ts"].forEach((path) => {
      const verdict = out.files.find((f) => f.path === path);
      expect(verdict?.verdict).toBe("flagged");
      expect(verdict?.findingIds).toContain(findingId);
    });
  });
});

// spec scan-orchestration-pi: a read-phase exclusion is outside Pi's
// selection domain — technical-skip/file-excluded, and never part of
// eligible or technicalSkipped.
describe("runScan read-phase exclusions under Pi", () => {
  it("marks a binary pseudo-group and a symlink as excluded from Pi", async () => {
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      exclusionDeps([detectorStub("pi", () => okResult([]))]),
    );

    expect(out.files.find(({ path }) => path === "a.ts")).toMatchObject({
      verdict: "clean",
      piStatus: "checked",
    });
    expect(out.files.filter(({ path }) => path !== "a.ts")).toEqual(EXCLUDED_FILES);
    expect(out.piCoverage).toEqual(EXCLUDED_PI_COVERAGE);
    expect(out.coverage.pi).toEqual({ checked: 1, skipped: 2, errors: 0 });
  });
});

describe("runScan read-phase exclusions under Pi (part 2)", () => {
  it("keeps a binary flagged by oss out of Pi's eligible count", async () => {
    const oss = detectorStub(
      "oss",
      ({ item }) =>
        okResult(item.path === "b.bin" ? [rawFinding("credential-secret", 1, "oss@test")] : []),
      true,
    );
    const pi = detectorStub("pi", () => okResult([]));
    const out = await runScan({ ...BASE_CONFIG, streams: ["oss", "pi"] }, exclusionDeps([oss, pi]));

    const binary = out.files.find(({ path }) => path === "b.bin");
    expect(binary).toMatchObject({
      verdict: "flagged",
      piStatus: "technical-skip",
      piReason: "file-excluded",
    });
    expect(binary?.findingIds).toHaveLength(1);
    expect(out.piCoverage).toEqual(EXCLUDED_PI_COVERAGE);
    expect(pi.calls).toHaveLength(1);
  });
});

describe("runScan read-phase exclusions under Pi (part 3)", () => {
  it("hands history the report's Pi state for a symlink", async () => {
    const readVerdicts = createCollector<readonly FileVerdict[]>();
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...exclusionDeps([detectorStub("pi", () => okResult([]))]),
        onReadPhaseVerdicts: (files) => {
          readVerdicts.add(files);
        },
      },
    );

    const link = out.files.find(({ path }) => path === "link.ts");
    expect(link).toMatchObject({
      piStatus: "technical-skip",
      piReason: "file-excluded",
    });
    expect(readVerdicts.items()).toEqual([[link]]);
  });
});

describe("runScan read-phase exclusions under Pi (part 4)", () => {
  it("hands history read-phase verdicts without Pi state when Pi is off", async () => {
    const readVerdicts = createCollector<readonly FileVerdict[]>();
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...exclusionDeps([detectorStub("oss", () => okResult([]), true)]),
        onReadPhaseVerdicts: (files) => {
          readVerdicts.add(files);
        },
      },
    );

    // A run without Pi must not overwrite a stored Pi state (spec
    // dashboard-history-coverage); the report still states Pi was disabled.
    expect(readVerdicts.items()).toEqual([
      [
        {
          path: "link.ts",
          verdict: "skipped",
          reason: "symlink",
          findingIds: [],
        },
      ],
    ]);
    expect(out.files.find(({ path }) => path === "link.ts")).toMatchObject({
      piStatus: "technical-skip",
      piReason: "pi-disabled",
    });
  });
});

describe("runScan read-phase exclusions under Pi (part 5)", () => {
  it("counts an excluded pseudo-group as a finished Pi decision", async () => {
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      exclusionDeps([detectorStub("pi", () => okResult([]))]),
    );

    expect(out.progress).toMatchObject({ done: 2, total: 2, pending: 0 });
  });
});
