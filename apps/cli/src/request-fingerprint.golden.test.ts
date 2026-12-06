// Compatibility pin (ADR 0009): the resume fingerprint (`request/v3`) and the
// request snapshot of a default `full` scan must keep their exact values after
// the Laya stream and `triage` mode are removed, so existing scans and caches
// stay resumable.

import type { Detector, ResolvedScanConfig } from "@codescan/core";
import type { ScanRecord } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { buildRequestFingerprint } from "./request-fingerprint.js";
import type { ResolvedInput } from "./scan-input.js";
import { assertResumeFingerprint } from "./ui/resume-fingerprint.js";
import type { BuiltDetectors } from "./wire-detectors.js";

const config = (
  streams: ResolvedScanConfig["streams"],
): ResolvedScanConfig => ({
  streams,
  maxFileBytes: 1_048_576,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  cacheEnabled: true,
  cacheDir: ".code-scanner-cache",
  reveal: false,
  noFail: false,
  // The pins below are the per-file legacy identity — the opt-out.
  piBatch: false,
  // Keep the synthetic provider config stable across fingerprint revisions.
  piProvider: {
    providerId: "gateway",
    apiKeyEnv: "LLM_API_KEY",
    modelId: "model-a",
  },
  customDetectors: [],
});

const resolved = (streams: ResolvedScanConfig["streams"]): ResolvedInput => ({
  config: config(streams),
  customSpecs: [],
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: [],
  roster: [],
  piGateStatus: { enabled: false, reason: "no-address" },
  gateNotices: [],
});

const detector = (id: Detector["id"], version: string): Detector => ({
  id,
  version,
  scan: () => Promise.resolve({ status: "ok", findings: [] }),
});

const built = (ids: readonly Detector["id"][]): BuiltDetectors => ({
  detectors: ids.map((id) => detector(id, `${id}@1.0.0`)),
  close: () => Promise.resolve(),
});

const env = {
  AGW_API_KEY: "k1",
  AGW_USER_ID: "u1",
  LLM_API_KEY: "k2",
  PATH: "/bin",
  HOME: "/home/x",
};

describe("request fingerprint golden values", () => {
  it("pins the oss-only default", () => {
    const fp = buildRequestFingerprint(resolved(["oss"]), built(["oss"]), {
      env,
    });
    expect(fp.configHash).toBe(
      "9ebd9b67b1d09117ffea33b1991641dfcdb42ba149238dd8a1b3a1f06aa39306",
    );
  });

  it("pins full mode with agw, pi and oss, and its snapshot", () => {
    const fp = buildRequestFingerprint(
      resolved(["agw", "pi", "oss"]),
      built(["agw", "pi", "oss"]),
      { env },
    );
    expect(fp.configHash).toBe(
      "441d8268bea10d54864b42abe406bf17ccf48b50f50f83f19ef627ef319df018",
    );
    expect(fp.request).toMatchObject({
      v: 1,
      streams: ["agw", "oss", "pi"],
      piMode: "full",
      piTriageThreshold: 0.3,
      maxFileBytes: 1_048_576,
      detectors: ["agw@1.0.0", "oss@1.0.0", "pi@1.0.0"],
    });
  });

  it("matches a stored full-scan snapshot on resume", () => {
    const current = buildRequestFingerprint(
      resolved(["agw", "pi", "oss"]),
      built(["agw", "pi", "oss"]),
      { env },
    );
    const stored: ScanRecord = {
      id: "old-full",
      targetDir: "/repo",
      headSha: undefined,
      startedAt: 1,
      finishedAt: 2,
      status: "stopped-manual",
      streams: ["agw", "oss", "pi"],
      configHash:
        "441d8268bea10d54864b42abe406bf17ccf48b50f50f83f19ef627ef319df018",
      reveal: false,
      progressDone: 1,
      progressTotal: 2,
      summary: null,
      request: JSON.parse(
        JSON.stringify(current.request),
      ) as ScanRecord["request"],
      progress: undefined,
      streamState: undefined,
    };
    expect(assertResumeFingerprint(stored, current)).toEqual(stored.request);
  });
});
