import type { StoredDetectorResult } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";
import { OSS_DETECTOR_VERSION } from "@codescan/detectors";
import type { HistoryStore, ScanRecord, ScanRequestSnapshot } from "@codescan/history";
import { expect, it, vi } from "vitest";

import type { RequestFingerprint } from "../../fingerprint/request-fingerprint.js";
import {
  assertStreamRetryFingerprint,
  mismatch,
  storedResultsForStreamRetry,
} from "../add-stream/stream-retry.js";
import {
  assertResumeFingerprint,
  coveredByScan,
  incompatibleResume,
  storedResultsForScan,
} from "./resume.js";
import {
  changedThresholdFingerprint,
  coverageCases,
  fingerprint,
  piBatchDriftCase,
  piSnapshotRequest,
  request,
  scan,
  storeOf,
  streamRun,
} from "./resume-test/resume-records.fixture.js";
import {
  buildPiBatchChain,
  coverageInput,
  resumeRefusalMessage,
} from "./resume-test/resume-scenarios.fixture.js";

it("rejects resume keys from the previous OSS adapter version", () => {
  const readKeys = vi.fn(() => new Map());
  const current = fingerprint({
    detectors: [`${OSS_DETECTOR_VERSION}+gl:current`, "agw@1.0.0"],
  });

  expect(() => storedResultsForScan(scan(), current, storeOf(readKeys))).toThrow(
    expect.objectContaining({ details: { reason: "detectors" } }),
  );
  expect(readKeys).not.toHaveBeenCalled();
});

it("rejects resuming a historical Jev-judged scan", () => {
  const judgedRequest: ScanRequestSnapshot = {
    ...request,
    judge: "jev",
  };
  const judgedScan = scan({ request: judgedRequest });

  expect(() => assertResumeFingerprint(judgedScan, fingerprint())).toThrow(
    expect.objectContaining({ code: "judge-deferred" }),
  );
  expect(() => assertResumeFingerprint(judgedScan, fingerprint())).toThrow(/cannot be resumed/i);
});

it("rejects reveal, legacy, config, and detector mismatches before reading keys", () => {
  const readKeys = vi.fn(() => new Map());
  const cases: readonly [ScanRecord, RequestFingerprint, string][] = [
    [scan({ reveal: true }), fingerprint(), "reveal-scan"],
    [scan({ request: undefined }), fingerprint(), "request-unavailable"],
    [scan(), fingerprint({ configHash: "changed" }), "config-hash"],
    [scan(), fingerprint({ detectors: ["agw@2.0.0", "oss@0.1.0"] }), "detectors"],
  ];
  cases.forEach(([stored, current, reason]) => {
    expect(() => storedResultsForScan(stored, current, storeOf(readKeys))).toThrow(
      expect.objectContaining({ details: { reason } }),
    );
  });
  expect(readKeys).not.toHaveBeenCalled();
});

it("recomputes within the same scan when a Pi-snapshot request's fingerprint changed", () => {
  const piScan = scan({ request: piSnapshotRequest });
  const changed = changedThresholdFingerprint(piSnapshotRequest);

  expect(incompatibleResume(piScan, changed)).toBe(true);
  expect(incompatibleResume(piScan, fingerprint({ request: piSnapshotRequest }))).toBe(false);
});

it("rejects hash drift the Pi snapshot does not explain before reading keys", () => {
  const piRequest = piSnapshotRequest;
  const piScan = scan({ request: piRequest });
  const changed = changedThresholdFingerprint(piRequest);
  const read = vi.fn((): Map<string, StoredDetectorResult> => new Map());
  const store = storeOf(read);

  expect(
    incompatibleResume(piScan, fingerprint({ configHash: "epoch-drift", request: piRequest })),
  ).toBe(false);
  expect(() =>
    storedResultsForScan(
      piScan,
      fingerprint({ configHash: "epoch-drift", request: piRequest }),
      store,
    ),
  ).toThrow(
    expect.objectContaining({
      code: "resume-mismatch",
      details: { reason: "config-hash" },
    }),
  );
  expect(storedResultsForScan(piScan, changed, store).size).toBe(0);
  expect(read).not.toHaveBeenCalled();
});

it("refuses a scan whose only drift is the pi +batch suffix, with a --no-pi-batch hint", () => {
  const { old, batched } = piBatchDriftCase();
  const refusalMessage = resumeRefusalMessage(old, batched);

  // A pure mode switch is not a Pi-knob recompute: it refuses instead
  // of silently rebasing the scan's evidence contract.
  expect(incompatibleResume(old, batched)).toBe(false);
  expect(() => assertResumeFingerprint(old, batched)).toThrow(
    expect.objectContaining({ code: "resume-mismatch" }),
  );
  // The hint is honest: there is no resume channel — only a new scan.
  expect(refusalMessage).toContain("--no-pi-batch");
  expect(refusalMessage).toContain("new scan");
  expect(refusalMessage).not.toContain("continue");
});

it("refuses stored results for a +batch drift without reading keys", () => {
  const { old, batched, read } = piBatchDriftCase();

  expect(() => storedResultsForScan(old, batched, storeOf(read))).toThrow(/--no-pi-batch/);
  expect(read).not.toHaveBeenCalled();
});

it("resumes the stored scan under the explicit pi opt-out identity", () => {
  const { old, oldRequest } = piBatchDriftCase();
  const legacy = fingerprint({
    detectors: oldRequest.detectors,
    request: oldRequest,
  });

  expect(assertResumeFingerprint(old, legacy)).toBe(oldRequest);
});

it("keeps a +batch jump stacked on other drift an ordinary Pi recompute", () => {
  const { old, oldRequest } = piBatchDriftCase();
  const mixed = fingerprint({
    configHash: "mixed",
    detectors: ["pi@0.7.0:m+batch", "agw@2.0.0"],
    request: {
      ...oldRequest,
      detectors: ["pi@0.7.0:m+batch", "agw@2.0.0"],
    },
  });

  expect(incompatibleResume(old, mixed)).toBe(true);
});

it("real chain: an opt-out run keeps the stored identity while the default build refuses with a hint", async () => {
  const chain = await buildPiBatchChain();
  try {
    expect(chain.builtLegacy.detectors[0]?.version).not.toMatch(/\+batch/);
    expect(chain.builtLegacy.detectors[0]?.batching).toBeUndefined();
    expect(chain.builtDefault.detectors[0]?.version).toMatch(/\+batch$/);
    expect(chain.builtDefault.detectors[0]?.batching).toBeDefined();

    const oldScan = scan({
      streams: ["pi"],
      configHash: chain.legacyFp.configHash,
      request: chain.legacyFp.request,
    });
    // A scan the pre-default binary recorded: the opt-out fingerprint
    // is byte-identical to what it would have written then.
    expect(assertResumeFingerprint(oldScan, chain.legacyFp)).toBe(oldScan.request);
    expect(() => assertResumeFingerprint(oldScan, chain.defaultFp)).toThrow(/--no-pi-batch/);
  } finally {
    await chain.close();
  }
});

it("rejects resuming a scan recorded in the removed triage mode before reading results", () => {
  const readKeys = vi.fn(() => new Map());
  const triage = scan({ request: { ...request, piMode: "triage" } });

  expect(() => storedResultsForScan(triage, fingerprint(), storeOf(readKeys))).toThrow(
    expect.objectContaining({ code: "triage-removed" }),
  );
  expect(readKeys).not.toHaveBeenCalled();
});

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

it("recomputes when the detector or model versions of a Pi-snapshot request changed", () => {
  const piRequest: ScanRequestSnapshot = { ...request, piMode: "full" };
  const piScan = scan({ request: piRequest });
  const changed = fingerprint({
    detectors: ["oss@0.1.0", "agw@2.0.0"],
    request: { ...piRequest, detectors: ["oss@0.1.0", "agw@2.0.0"] },
  });

  expect(incompatibleResume(piScan, changed)).toBe(true);
});

it("keeps rejecting requests without a Pi snapshot and unusable scans", () => {
  expect(incompatibleResume(scan(), fingerprint({ configHash: "x" }))).toBe(false);
  expect(() =>
    incompatibleResume(
      scan({ reveal: true, request: { ...request, piMode: "full" } }),
      fingerprint({ configHash: "x" }),
    ),
  ).toThrow(expect.objectContaining({ code: "reveal-scan" }));
});

it("reads only original request stream keys, preserving OSS subsets", () => {
  const key = streamKeyOf("oss", ["fio"]);
  const readKeys = vi.fn((...args: [string, string]) => {
    const [, streamKey] = args;
    return new Map([[`done:${streamKey}`, { findings: [] }]]);
  });

  expect(new Set(storedResultsForScan(scan(), fingerprint(), storeOf(readKeys)).keys())).toEqual(
    new Set(["done:agw", `done:${key}`]),
  );
  expect(readKeys.mock.calls.map(([, streamKey]) => streamKey)).toEqual(["agw", key]);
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

it.each(coverageCases)(
  "computes OSS union coverage: $baseline + $completed => $requested",
  (coverageCase) => {
    expect(coveredByScan(coverageInput(coverageCase))).toBe(coverageCase.covered);
  },
);

it("the +batch refusal names a new scan — there is no resume channel", () => {
  const hinted = mismatch("config-hash", "pi-batch");
  expect(hinted.code).toBe("resume-mismatch");
  expect(hinted.message).toContain("--no-pi-batch");
  expect(hinted.message).toContain("new scan");
  expect(hinted.message).not.toContain("continue");

  expect(mismatch("config-hash").message).not.toContain("--no-pi-batch");
});

it("refuses to reuse keys from a prior stream run with changed detector or a +batch jump", () => {
  expect(() =>
    assertStreamRetryFingerprint([streamRun()], "oss:gitleaks", {
      streamKey: "oss:gitleaks",
      detectorFp: "oss@0.1.0+gl:changed",
      inputFp: "stream-fp",
    }),
  ).toThrow(expect.objectContaining({ code: "detector-fp-mismatch" }));
  // A stored `pi@…` retried as `pi@…+batch` is the default-jump
  // refusal — the same opt-out hint a resume refusal carries.
  expect(() =>
    assertStreamRetryFingerprint([streamRun({ streamKey: "pi", detectorFp: "pi@0.7.0:m" })], "pi", {
      streamKey: "pi",
      detectorFp: "pi@0.7.0:m+batch",
      inputFp: "stream-fp",
    }),
  ).toThrow(/--no-pi-batch/);
});

it("refuses to reuse keys when prior stream inputs changed or fingerprints are missing", () => {
  expect(() =>
    assertStreamRetryFingerprint([streamRun()], "oss:gitleaks", {
      streamKey: "oss:gitleaks",
      detectorFp: "oss@0.1.0+gl:abc",
      inputFp: "changed",
    }),
  ).toThrow(expect.objectContaining({ code: "inputs-drift" }));
  expect(() =>
    assertStreamRetryFingerprint(
      [streamRun({ detectorFp: undefined, inputFp: undefined })],
      "oss:gitleaks",
      {
        streamKey: "oss:gitleaks",
        detectorFp: "oss@0.1.0+gl:abc",
        inputFp: "stream-fp",
      },
    ),
  ).toThrow(expect.objectContaining({ code: "resume-mismatch" }));
});

it("does not read interrupted stream results until both fingerprints match", () => {
  const readResults = vi.fn(() => new Map([["done", { findings: [] }]]));
  const streamFingerprint = {
    streamKey: "oss:gitleaks",
    detectorFp: "oss@0.1.0+gl:abc",
    inputFp: "changed",
  };

  expect(() =>
    storedResultsForStreamRetry({
      runs: [streamRun()],
      streamKey: "oss:gitleaks",
      current: streamFingerprint,
      readResults,
    }),
  ).toThrow(expect.objectContaining({ code: "inputs-drift" }));
  expect(readResults).not.toHaveBeenCalled();

  expect(
    storedResultsForStreamRetry({
      runs: [streamRun()],
      streamKey: "oss:gitleaks",
      current: { ...streamFingerprint, inputFp: "stream-fp" },
      readResults,
    }),
  ).toEqual(new Map([["done", { findings: [] }]]));
  expect(readResults).toHaveBeenCalledTimes(1);
});
