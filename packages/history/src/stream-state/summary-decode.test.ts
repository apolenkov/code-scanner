import { describe, expect, it } from "vitest";

import { scanFromRow } from "../history-contract/history-run-rows.js";
import type { Row } from "../row-codecs/row-codecs.js";
import { decodeScanSummary } from "./summary-decode.js";

const provenance = {
  providerId: "p",
  modelId: "m",
  modelRevision: "unknown",
  routeFingerprint: "r",
  detectorVersion: "pi@1",
  contractVersion: "pi-review-v1",
};
const coverage = {
  mode: "full",
  eligible: 3,
  selected: 3,
  checked: 2,
  notSelected: 0,
  errors: 1,
  technicalSkipped: 0,
  calls: 2,
};
const assessment = {
  status: "scored",
  ranges: [
    {
      id: "0:10",
      startOffset: 0,
      endOffset: 10,
      span: { startLine: 1, endLine: 1 },
      scores: { personal: 0.9, credentials: 0, corporate: 0, marker: 0 },
      inputTokens: 24,
      model: "multilingual",
      modelRevision: "laya@1",
      questionVersion: "questions@1",
    },
  ],
  textChars: 10,
  questionsVersion: "questions@1",
  model: "multilingual",
  modelRevision: "laya@1",
};

const nonObjectTest = (): void => {
  it("returns nothing for non-object input", () => {
    expect(decodeScanSummary(null)).toEqual({});
    expect(decodeScanSummary([1])).toEqual({});
    expect(decodeScanSummary("x")).toEqual({});
  });
};

const usageTest = (): void => {
  it("decodes usage and defaults piAttempts to piCalls", () => {
    expect(
      decodeScanSummary({
        usage: { piCalls: 2, piTokens: { input: 1, output: 2 } },
      }).usage,
    ).toEqual({ piCalls: 2, piAttempts: 2, piTokens: { input: 1, output: 2 } });
  });
};

const malformedUsageTest = (): void => {
  it.each([
    { piCalls: -1, piTokens: { input: 1, output: 2 } },
    { piCalls: 1, piTokens: { input: "1", output: 2 } },
    { piCalls: Number.NaN, piTokens: { input: 1, output: 2 } },
    { piCalls: 1 },
    { piCalls: 1.5, piTokens: { input: 1, output: 2 } },
    { piCalls: 1, piTokens: { input: 1.5, output: 2 } },
  ])("drops malformed usage %#", (usage) => {
    expect(decodeScanSummary({ usage }).usage).toBeUndefined();
  });
};

const fractionalAttemptsTest = (): void => {
  it("defaults a fractional piAttempts to piCalls instead of passing it through", () => {
    expect(
      decodeScanSummary({
        usage: {
          piCalls: 1,
          piTokens: { input: 1, output: 2 },
          piAttempts: 2.5,
        },
      }).usage,
    ).toEqual({
      piCalls: 1,
      piAttempts: 1,
      piTokens: { input: 1, output: 2 },
    });
  });
};

const coverageTest = (): void => {
  it("validates pi coverage and provenance, dropping malformed parts", () => {
    const decoded = decodeScanSummary({
      pi: {
        piCoverage: coverage,
        piProvenance: provenance,
        layaAssessments: [],
      },
    });
    expect(decoded.pi?.piCoverage).toEqual(coverage);
    expect(decoded.pi?.piProvenance).toEqual(provenance);
    const bad = decodeScanSummary({
      pi: {
        piCoverage: { ...coverage, eligible: 99 },
        piProvenance: { ...provenance, extra: "y" },
      },
    });
    expect(bad.pi).toEqual({});
    expect(decodeScanSummary({ pi: { piProvenance: null } }).pi).toEqual({
      piProvenance: null,
    });
  });
};

const timingsTest = (): void => {
  it("accepts timings without layaCallMs and drops a legacy one", () => {
    expect(decodeScanSummary({ timings: { totalWallMs: 9, piCallMs: 4 } }).timings).toEqual({
      totalWallMs: 9,
      piCallMs: 4,
    });
    expect(
      decodeScanSummary({
        timings: { totalWallMs: 9, layaCallMs: 3, piCallMs: 4 },
      }).timings,
    ).toEqual({ totalWallMs: 9, piCallMs: 4 });
  });
};

const legacyTriageTest = (): void => {
  it("decodes a legacy triage summary with Laya timings and assessments", () => {
    const sha256 = "a".repeat(64);
    const decoded = decodeScanSummary({
      timings: { totalWallMs: 9, layaCallMs: 3, piCallMs: 4 },
      pi: {
        piCoverage: { ...coverage, mode: "triage", threshold: 0.3 },
        layaAssessments: [{ sha256, paths: ["a.ts"], assessment }],
      },
    });
    expect(decoded.timings).toEqual({ totalWallMs: 9, piCallMs: 4 });
    expect(decoded.pi?.piCoverage).toMatchObject({
      mode: "triage",
      threshold: 0.3,
    });
    expect(decoded.pi).not.toHaveProperty("layaAssessments");
  });
};

const thresholdTest = (): void => {
  it("rejects a threshold on full mode and a missing one on triage", () => {
    expect(
      decodeScanSummary({ pi: { piCoverage: { ...coverage, threshold: 0.3 } } }).pi?.piCoverage,
    ).toBeUndefined();
    expect(
      decodeScanSummary({ pi: { piCoverage: { ...coverage, mode: "triage" } } }).pi?.piCoverage,
    ).toBeUndefined();
  });
};

describe("decodeScanSummary", () => {
  nonObjectTest();
  usageTest();
  malformedUsageTest();
  fractionalAttemptsTest();
  coverageTest();
  timingsTest();
  legacyTriageTest();
  thresholdTest();
});

const hash = "a".repeat(64);
const rowWith = (request: string): Row => ({
  id: "s",
  target_dir: "/t",
  head_sha: null,
  started_at: 1,
  finished_at: null,
  status: "running",
  streams_json: "[]",
  config_hash: "c",
  reveal: 0,
  progress_done: 0,
  progress_total: 0,
  summary_json: null,
  request_json: request,
  progress_json: null,
  stream_state_json: null,
});
const valid = {
  v: 1,
  streams: ["oss"],
  maxFileBytes: 10,
  inputHashes: { internalDomains: hash, roster: hash, customSpecs: hash },
  detectors: ["oss@1"],
};

const validSnapshotTest = (): void => {
  it("accepts a complete snapshot", () => {
    expect(scanFromRow(rowWith(JSON.stringify(valid))).request).toEqual(valid);
  });
};

const invalidSnapshotTest = (): void => {
  it.each([
    ['{"v":1}', "streams"],
    [JSON.stringify({ ...valid, streams: "oss" }), "streams"],
    [JSON.stringify({ ...valid, maxFileBytes: -1 }), "maxFileBytes"],
    [JSON.stringify({ ...valid, inputHashes: {} }), "inputHashes"],
    [JSON.stringify({ ...valid, detectors: [1] }), "detectors"],
    [JSON.stringify({ ...valid, piReviewProvenance: { providerId: "x" } }), "piReviewProvenance"],
  ])("throws the history error for %s", (request, field) => {
    expect(() => scanFromRow(rowWith(request))).toThrow(
      `history: scans.request_json holds invalid ${field}`,
    );
  });
};

describe("scanFromRow request_json", () => {
  validSnapshotTest();
  invalidSnapshotTest();
});
