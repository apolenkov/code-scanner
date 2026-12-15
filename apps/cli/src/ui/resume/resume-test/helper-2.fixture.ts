import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { StoredDetectorResult } from "@codescan/core";
import type { HistoryStore, ScanRecord, ScanRequestSnapshot } from "@codescan/history";
import { expect, it, vi } from "vitest";

import type { Io } from "../../../exit-code/io.js";
import type { RequestFingerprint } from "../../../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../../../scan-command/scan-input.js";
import { resolveInput } from "../../../scan-command/scan-input.js";
import { buildDetectors, detectorInput } from "../../../stream-activity/wire-detectors.js";
import { mismatch } from "../../sse/stream-retry.js";
import { assertResumeFingerprint, incompatibleResume, storedResultsForScan } from "../resume.js";
import type { SplitStep0005Context } from "./helper-1.fixture.js";
import {
  caseStep0012,
  caseStep0013,
  fingerprint,
  request,
  scan,
  splitArray0002,
  splitObject0001,
  splitStep0001,
  splitStep0002,
  splitStep0004,
  splitStep0008,
  splitStep0011,
  splitStep0015,
  storeOf,
  withProvider,
} from "./helper-1.fixture.js";

export function caseStep0004(
  context: Readonly<{
    readonly piScan: ScanRecord;
    readonly changed: RequestFingerprint;
    readonly piRequest: ScanRequestSnapshot;
    readonly store: HistoryStore;
    readonly read: import("vitest").Mock<
      () => Map<string, import("@codescan/core").StoredDetectorResult>
    >;
  }>,
): void {
  const { piScan, changed, piRequest, store, read } = context;
  expect(incompatibleResume(piScan, changed)).toBe(true);
  expect(incompatibleResume(piScan, fingerprint({ request: piRequest }))).toBe(false);
  expect(
    incompatibleResume(piScan, fingerprint({ configHash: "epoch-drift", request: piRequest })),
  ).toBe(false);
  splitStep0002({ piScan, piRequest, store, changed, read });
}

async function splitStep0003(legacy: ResolvedInput, io: Io, current: ResolvedInput): Promise<void> {
  const builtLegacy = buildDetectors(
    detectorInput(withProvider(legacy), {
      streams: ["pi"],
      trackedPaths: new Set(["a.ts"]),
      env: io.env,
    }),
  );
  const builtDefault = buildDetectors(
    detectorInput(withProvider(current), {
      streams: ["pi"],
      trackedPaths: new Set(["a.ts"]),
      env: io.env,
    }),
  );
  await splitStep0001({ builtLegacy, builtDefault, legacy, io, current });
}

function splitStep0005(splitContext: SplitStep0005Context): void {
  const { old, batched, read, oldRequest } = splitContext;
  expect(incompatibleResume(old, batched)).toBe(false);
  expect(() => assertResumeFingerprint(old, batched)).toThrow(
    expect.objectContaining({ code: "resume-mismatch" }),
  );
  const refusalMessage = (() => {
    try {
      assertResumeFingerprint(old, batched);
    } catch (error) {
      return (error as Error).message;
    }
    throw new Error("expected the +batch refusal");
  })();
  expect(refusalMessage).toContain("--no-pi-batch");
  expect(refusalMessage).toContain("new scan");
  expect(refusalMessage).not.toContain("continue");
  splitStep0004({ old, batched, read, oldRequest });
}

async function splitStep0007(root: string, io: Io): Promise<void> {
  try {
    const legacy = await resolveInput(
      { command: "scan", target: root, flags: { piBatch: false } },
      io,
    );
    const current = await resolveInput({ command: "scan", target: root, flags: {} }, io);
    if (typeof legacy === "number" || typeof current === "number") {
      throw new TypeError("expected a resolved input");
    }
    await splitStep0003(legacy, io, current);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function splitStep0009(oldRequest: ScanRequestSnapshot): void {
  const old = scan({ request: oldRequest, streams: ["pi", "agw"] });
  const batched = fingerprint({
    configHash: "batch-fp",
    detectors: ["pi@0.7.0:m+batch", "agw@1.0.0"],
    request: {
      ...oldRequest,
      detectors: ["pi@0.7.0:m+batch", "agw@1.0.0"],
    },
  });
  const read = vi.fn((): Map<string, StoredDetectorResult> => new Map());
  splitStep0005({ old, batched, read, oldRequest });
}

function splitStep0012(): void {
  it("the +batch refusal names a new scan — there is no resume channel", () => {
    const hinted = mismatch("config-hash", "pi-batch");
    expect(hinted.code).toBe("resume-mismatch");
    expect(hinted.message).toContain("--no-pi-batch");
    expect(hinted.message).toContain("new scan");
    expect(hinted.message).not.toContain("continue");

    expect(mismatch("config-hash").message).not.toContain("--no-pi-batch");
  });
  it("refuses to reuse keys from a prior stream run with changed inputs or detector", () => {
    caseStep0012();
    caseStep0013();
  });
  splitStep0011();
}

function splitStep0013(
  coverageCases: readonly {
    readonly baseline: readonly string[];
    readonly completed: readonly string[];
    readonly requested: string;
    readonly covered: boolean;
  }[],
): void {
  it.each(coverageCases)(
    "computes OSS union coverage: $baseline + $completed => $requested",
    ({ baseline, completed, requested, covered }) => {
      const stored = scan({
        request: {
          ...request,
          streams: baseline.map((key) => (key.startsWith("oss") ? "oss" : key)),
          ...(baseline.includes("oss") ? {} : { ossTools: ["fio"] as const }),
        },
      });
      splitStep0008({ completed, requested, stored, covered });
    },
  );
  splitStep0012();
}

function splitStep0016(): void {
  const coverageCases: readonly {
    readonly baseline: readonly string[];
    readonly completed: readonly string[];
    readonly requested: string;
    readonly covered: boolean;
  }[] = [...splitArray0002()];
  splitStep0013(coverageCases);
}

function splitStep0017(): void {
  it("reads only original request stream keys, preserving OSS subsets", () => {
    splitStep0015();
  });
  it("fences stored results with the current fingerprint of each detector", () => {
    const read = vi.fn(() => new Map());
    const store = { storedResultsForStream: read } as unknown as HistoryStore;

    storedResultsForScan(scan(), fingerprint(), store);

    expect(read.mock.calls).toEqual([
      ["scan-1", "agw", { inputFp: "config-fp", detectorFp: "agw@1.0.0" }],
      ["scan-1", "oss:fio", { inputFp: "config-fp", detectorFp: "oss@0.1.0" }],
    ]);
  });
  splitStep0016();
}

function splitStep0018(): void {
  it("keeps rejecting requests without a Pi snapshot and unusable scans", () => {
    expect(incompatibleResume(scan(), fingerprint({ configHash: "x" }))).toBe(false);
    expect(() =>
      incompatibleResume(
        scan({ reveal: true, request: { ...request, piMode: "full" } }),
        fingerprint({ configHash: "x" }),
      ),
    ).toThrow(expect.objectContaining({ code: "reveal-scan" }));
  });
  splitStep0017();
}

function splitStep0019(): void {
  it("recomputes when the detector or model versions of a Pi-snapshot request changed", () => {
    const piRequest: ScanRequestSnapshot = { ...request, piMode: "full" };
    const piScan = scan({ request: piRequest });
    const changed = fingerprint({
      detectors: ["oss@0.1.0", "agw@2.0.0"],
      request: { ...piRequest, detectors: ["oss@0.1.0", "agw@2.0.0"] },
    });

    expect(incompatibleResume(piScan, changed)).toBe(true);
  });
  splitStep0018();
}

function splitStep0020(): void {
  it("rejects resuming a scan that ran the removed laya stream before reading results", () => {
    const readKeys = vi.fn(() => new Map());
    const withLaya = scan({
      request: { ...request, streams: ["agw", "laya"], piMode: "full" },
    });

    expect(() => storedResultsForScan(withLaya, fingerprint(), storeOf(readKeys))).toThrow(
      expect.objectContaining({ code: "laya-removed" }),
    );
    expect(readKeys).not.toHaveBeenCalled();
  });
  splitStep0019();
}

function splitStep0021(): void {
  it("real chain: an opt-out run keeps the stored identity while the default build refuses with a hint", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-pibatch-"));
    const io: Io = {
      ...splitObject0001(),
    };
    await splitStep0007(root, io);
  });
  it("rejects resuming a scan recorded in the removed triage mode before reading results", () => {
    const readKeys = vi.fn(() => new Map());
    const triage = scan({ request: { ...request, piMode: "triage" } });

    expect(() => storedResultsForScan(triage, fingerprint(), storeOf(readKeys))).toThrow(
      expect.objectContaining({ code: "triage-removed" }),
    );
    expect(readKeys).not.toHaveBeenCalled();
  });
  splitStep0020();
}

export function splitStep0022(): void {
  it("refuses a scan whose only drift is the pi +batch suffix, with a --no-pi-batch hint", () => {
    const oldRequest: ScanRequestSnapshot = {
      ...request,
      streams: ["pi", "agw"],
      piMode: "full",
      piTriageThreshold: 0.3,
      detectors: ["pi@0.7.0:m", "agw@1.0.0"],
    };
    splitStep0009(oldRequest);
  });
  splitStep0021();
}
