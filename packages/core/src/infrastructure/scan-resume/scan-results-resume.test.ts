// Resume behaviours: detector-result validation,
// locale-independent ordering, content re-read before paid calls,
// fail-fast dispatch, stream dedupe, stored-result resume semantics,
// Pi-only usage, safe skip reasons, text-free persistence events,
// accurate done/pending and cache-flush error handling.

import { describe, expect, it } from "vitest";

import { normalizeFinding } from "../../application/fusion-mask/fusion.service.js";
import type { Detector } from "../../application/ports/detector.port.js";
import type { FileItemResult } from "../../application/ports/file-source.port.js";
import type {
  GroupCompleted,
  ScanDeps,
} from "../../application/scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../../application/scan-orchestrator/scan-orchestrator.js";
import type { Finding } from "../../domain/finding/finding.js";
import type { DetectorId } from "../../domain/finding/finding-kind.js";
import {
  BASE_CONFIG,
  createCollector,
  createCounters,
  createPeakTracker,
  depsFor,
  detectorStub,
  entry,
  fileItem,
  okResult,
  rawFinding,
  resumeMap,
  SERIAL,
} from "./scan-results-resume.fixture.js";

const finding = (
  ...parts: readonly [
    path: string,
    kind: "person-name" | "internal-domain",
    line: number,
    detector: DetectorId,
  ]
): Finding =>
  normalizeFinding(rawFinding(parts[1], parts[2], "t@1"), {
    path: parts[0],
    detector: parts[3],
    reveal: false,
  });

const scanOss = (deps: ScanDeps): ReturnType<typeof runScan> =>
  runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps);

const withRead = (base: ScanDeps, read: ScanDeps["fileSource"]["read"]): ScanDeps => ({
  ...base,
  fileSource: { read },
});

const driftRead =
  (base: ScanDeps, reads: ReturnType<typeof createCounters>): ScanDeps["fileSource"]["read"] =>
  async (e, o) => {
    const count = reads.bump(e.path);
    if (e.path === "b.ts" && count === 2) {
      return { ok: true, item: fileItem("b.ts", "changed", "changed-sha") };
    }
    return base.fileSource.read(e, o);
  };

const boundedRead =
  (
    base: ScanDeps,
    reads: ReturnType<typeof createCounters>,
    active: ReturnType<typeof createPeakTracker>,
  ): ScanDeps["fileSource"]["read"] =>
  async (e, o) => {
    if (reads.bump(e.path) === 1) return base.fileSource.read(e, o);
    active.enter();
    await new Promise((resolve) => setTimeout(resolve, 1));
    const result = await base.fileSource.read(e, o);
    active.leave();
    return result;
  };

describe("stored detector results", () => {
  it("a persisted key with findings restores them — the file is flagged, not clean", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
    ]);
    const stored = finding("a.ts", "internal-domain", 2, "oss");
    const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: {
          completed: resumeMap([["a.ts|oss", [stored]]]),
        },
      },
    );
    // The stored key is proof of a finished stream — the detector is not
    // called for a.ts and its stored findings land in the report.
    expect(oss.calls).toEqual(["b.ts"]);
    const a = out.files.find((f) => f.path === "a.ts");
    expect(a?.verdict).toBe("flagged");
    expect(a?.findingIds).toEqual(
      out.findings.filter((f) => f.paths.includes("a.ts")).map((f) => f.id),
    );
    expect(out.findings.map((f) => f.paths)).toEqual([["a.ts"], ["b.ts"]]);
  });
});

describe("stored detector results (part 2)", () => {
  it("a stored empty findings array is confirmed-clean evidence — no detector call", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: { completed: resumeMap([["a.ts|oss", []]]) },
      },
    );
    expect(oss.calls).toEqual([]);
    expect(out.files[0]).toMatchObject({ verdict: "clean" });
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
  });
  it("a missing stored result is not clean evidence — the detector re-runs", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: { completed: new Map() },
      },
    );
    expect(oss.calls).toEqual(["a.ts"]);
    expect(out.files[0]?.verdict).toBe("flagged");
  });
});

describe("stored detector results (part 3)", () => {
  it("rechecks path-only groups even if a path-keyed resume entry was supplied", async () => {
    const base = depsFor(new Map([["large.bin", { text: "" }]]), []);
    const oss = detectorStub("oss", () => okResult([]), true);
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...base,
        detectors: [oss],
        fileSource: {
          read: (): Promise<FileItemResult> => Promise.resolve({ ok: false, reason: "size" }),
        },
        resume: {
          completed: resumeMap([["path:large.bin|oss", []]]),
        },
      },
    );

    expect(oss.calls).toEqual(["large.bin"]);
    expect(out.coverage.oss).toEqual({ checked: 0, skipped: 1, errors: 0 });
  });
});

describe("active-group re-read", () => {
  it("detectors never see changed bytes: sha mismatch → error, no calls", async () => {
    const live = new Map([["a.ts", { text: "v1", sha: "sha-1" }]]);
    const seen = createCollector<string>();
    const oss = detectorStub("oss", (input) => {
      seen.add(input.item.text);
      return okResult([]);
    });
    const deps = depsFor(live, [oss]);
    const reads = createCounters();
    const wrapped = withRead(deps, (e, o) => {
      // After pass 1 hashed a.ts as sha-1, the bytes drifted.
      if (reads.bump(e.path) > 1) {
        return Promise.resolve({ ok: true, item: fileItem(e.path, "v2", "sha-2") });
      }
      return deps.fileSource.read(e, o);
    });
    const out = await scanOss(wrapped);

    expect(oss.calls).toEqual([]);
    expect(seen.items()).toEqual([]);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "file-changed",
    });
    expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
  });
});

describe("active-group re-read (part 2)", () => {
  it("checks every duplicate path before sending the shared content to a detector", async () => {
    const live = new Map([
      ["a.ts", { text: "same", sha: "same-sha" }],
      ["b.ts", { text: "same", sha: "same-sha" }],
    ]);
    const base = depsFor(live, []);
    const reads = createCounters();
    const oss = detectorStub("oss", () => okResult([]));
    const out = await scanOss(withRead({ ...base, detectors: [oss] }, driftRead(base, reads)));

    expect(oss.calls).toEqual([]);
    expect(
      out.files.map((file) => ({
        path: file.path,
        verdict: file.verdict,
        code: file.verdict === "error" ? file.code : undefined,
      })),
    ).toEqual([
      { path: "a.ts", verdict: "error", code: "file-changed" },
      { path: "b.ts", verdict: "error", code: "file-changed" },
    ]);
  });
});

describe("active-group re-read (part 3)", () => {
  it("bounds active-group re-reads by concurrency.files", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
    ]);
    const base = depsFor(files, []);
    const reads = createCounters();
    const active = createPeakTracker();
    const oss = detectorStub("oss", () => okResult([]));

    await runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { ...SERIAL, files: 1, oss: 4 },
      },
      withRead({ ...base, detectors: [oss] }, boundedRead(base, reads, active)),
    );

    expect(active.peak()).toBe(1);
  });
});

const abortedScanTest = async (): Promise<void> => {
  const controller = new AbortController();
  const completed = createCollector<GroupCompleted>();
  const aborting = detectorStub("oss", () => {
    controller.abort();
    return Promise.reject(new Error("aborted"));
  });
  const aborted = await scanOss({
    ...depsFor(new Map([["a.ts", { text: "a" }]]), [aborting]),
    signal: controller.signal,
    onGroupCompleted: (group) => {
      completed.add(group);
    },
  });
  expect(aborted.status).toBe("stopped-manual");
  expect(aborted.files).toEqual([
    {
      path: "a.ts",
      verdict: "skipped",
      reason: "detector-skip",
      findingIds: [],
    },
  ]);
  expect(aborted.coverage.oss).toEqual({ checked: 0, skipped: 1, errors: 0 });
  expect(aborted.progress).toMatchObject({ done: 0, total: 1, pending: 1 });
  expect(completed.items()).toHaveLength(1);
  expect(completed.items()[0]?.resumeKeys).toEqual([]);
};

const timeoutScanTest = async (): Promise<void> => {
  const timedOut = detectorStub("oss", () => ({
    status: "error",
    code: "oss-timeout",
  }));
  const timedOutRun = await scanOss(depsFor(new Map([["a.ts", { text: "a" }]]), [timedOut]));
  expect(timedOutRun.files[0]).toMatchObject({
    verdict: "error",
    code: "detector-error",
  });
  expect(timedOutRun.coverage.oss).toEqual({
    checked: 0,
    skipped: 0,
    errors: 1,
  });
};

const abortAndTimeoutTest = async (): Promise<void> => {
  await abortedScanTest();
  await timeoutScanTest();
};

describe("active-group re-read (part 4)", () => {
  it(
    "records an abort-triggered in-flight failure as pending skip; request timeout stays an error",
    abortAndTimeoutTest,
  );
});

describe("active-group re-read (part 5)", () => {
  it("a failed re-read is an error verdict, never a detector call", async () => {
    const deps = depsFor(new Map([["a.ts", { text: "x" }]]), []);
    const reads = createCounters();
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...deps,
        detectors: [oss],
        fileSource: {
          read: (e, o): Promise<FileItemResult> =>
            reads.bump(e.path) === 1
              ? deps.fileSource.read(e, o)
              : Promise.resolve({
                  ok: false,
                  error: { code: "file-read-failed", message: "denied" },
                }),
        },
      },
    );
    expect(oss.calls).toEqual([]);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "file-read-failed",
    });
  });
});

describe("active-group re-read (part 6)", () => {
  it("detectors receive the re-read item, not the pass-1 snapshot", async () => {
    const live = new Map([["a.ts", { text: "v1", sha: "sha-1" }]]);
    const seenTexts = createCollector<string>();
    const deps = depsFor(live, []);
    const reads = createCounters();
    const oss = detectorStub("oss", (input) => {
      seenTexts.add(input.item.text);
      return okResult([]);
    });
    await scanOss(
      withRead({ ...deps, detectors: [oss] }, (e, o) => {
        if (reads.bump(e.path) > 1) {
          // Same sha as pass 1 — the file "grew" inside a stable hash
          // is impossible; use an equal-content rewrite (identical sha)
          // so the bytes sent are the re-read bytes.
          return Promise.resolve({
            ok: true,
            item: fileItem("a.ts", "v1-reread", "sha-1"),
          });
        }
        return deps.fileSource.read(e, o);
      }),
    );
    expect(seenTexts.items()).toEqual(["v1-reread"]);
  });
});

describe("deterministic ordering", () => {
  it("canonical path uses UTF-16 code-unit order — 'Z.ts' beats 'a.ts'", async () => {
    const files = new Map([
      ["a.ts", { text: "same", sha: "dupsha" }],
      ["Z.ts", { text: "same", sha: "dupsha" }],
    ]);
    const completed = createCollector<GroupCompleted>();
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => {
          completed.add(g);
        },
      },
    );
    expect(completed.items()[0]?.scan.group.canonical.path).toBe("Z.ts");
    expect(completed.items()[0]?.paths).toEqual(["Z.ts", "a.ts"]);
  });
});

describe("deterministic ordering (part 2)", () => {
  it("a permuted discovery order yields identical verdict order and finding ids", async () => {
    const entries = ["Z.ts", "a.ts", "m.ts"];
    const mkDeps = (order: readonly string[], d: Detector): ScanDeps => ({
      ...depsFor(new Map(order.map((p) => [p, { text: "x" }])), [d]),
      discovery: {
        list: () => Promise.resolve(order.map(entry)),
      },
    });
    const one = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      mkDeps(
        entries,
        detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")])),
      ),
    );
    const two = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      mkDeps(
        [...entries].reverse(),
        detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")])),
      ),
    );
    expect(one.files).toEqual(two.files);
    expect(one.findings).toEqual(two.findings);
    expect(one.files.map((f) => f.path)).toEqual(["Z.ts", "a.ts", "m.ts"]);
  });
});
