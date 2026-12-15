// The Pi batch mode (default-on since ADR 0011) is a different detector
// identity: its
// `+batch` version suffix must surface in the resume fingerprint's
// `detectors` list and shift `configHash` (through the default
// provenance's detectorVersion), so a non-batch scan never resumes into
// a batch one. Golden pins live in request-fingerprint.golden.test.ts.

import { expect, it } from "vitest";

import type { ResolvedInput } from "../scan-command/scan-input.js";
import type { BuiltDetectors } from "../stream-activity/wire-detectors.js";
import { buildRequestFingerprint, type RequestFingerprint } from "./request-fingerprint.js";

const resolved = (): ResolvedInput => ({
  config: {
    streams: ["pi"],
    maxFileBytes: 1_048_576,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: true,
    cacheDir: ".code-scanner-cache",
    reveal: false,
    noFail: false,
    allowCheckErrors: false,
    failOnSkip: false,
    piBatch: false,
    customDetectors: [],
  },
  customSpecs: [],
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: [],
  roster: [],
  inputNotices: [],
});

const piDetector = (version: string): BuiltDetectors => ({
  detectors: [
    {
      id: "pi",
      version,
      scan: () => Promise.resolve({ status: "ok", findings: [] }),
    },
  ],
  close: () => Promise.resolve(),
});

const env = { LLM_API_KEY: "k2", PATH: "/bin", HOME: "/home/x" };

const fingerprintOf = (
  config: Partial<ResolvedInput["config"]>,
  detectorVersion = "pi@0.7.0:m",
): RequestFingerprint =>
  buildRequestFingerprint(
    { ...resolved(), config: { ...resolved().config, ...config } },
    piDetector(detectorVersion),
    { env },
  );

it("the +batch version lands in detectors and shifts configHash", () => {
  const base = buildRequestFingerprint(resolved(), piDetector("pi@0.7.0:m"), {
    env,
  });
  const batched = buildRequestFingerprint(resolved(), piDetector("pi@0.7.0:m+batch"), { env });
  expect(base.request.detectors).toEqual(["pi@0.7.0:m"]);
  expect(batched.request.detectors).toEqual(["pi@0.7.0:m+batch"]);
  expect(batched.configHash).not.toBe(base.configHash);
});

it("keeps --allow-check-errors out of the request and config hash", () => {
  const base = resolved();
  const allowed = {
    ...base,
    config: { ...base.config, allowCheckErrors: true },
  };
  expect(buildRequestFingerprint(allowed, piDetector("pi@0.7.0:m"), { env })).toEqual(
    buildRequestFingerprint(base, piDetector("pi@0.7.0:m"), { env }),
  );
});

it("batch limits shift configHash only while the mode is on", () => {
  const fingerprint = (config: Partial<ResolvedInput["config"]>): string =>
    fingerprintOf(config, "pi@0.7.0:m+batch").configHash;
  const on = fingerprint({ piBatch: true });
  expect(fingerprint({ piBatch: true, piBatchMaxFiles: 64 })).not.toBe(on);
  expect(fingerprint({ piBatch: true, piBatchMaxFiles: 64 })).not.toBe(
    fingerprint({ piBatch: true, piBatchMaxFiles: 5 }),
  );
  expect(fingerprint({ piBatch: true, piBatchMaxInputTokens: 9000 })).not.toBe(on);
  // Limits without the mode are inert: the hash stays as it was.
  expect(fingerprint({ piBatchMaxFiles: 64 })).toBe(fingerprint({}));
});

it("shifts configHash only when piWindowTokens is set, batch mode or not", () => {
  expect(fingerprintOf({ piWindowTokens: 30_000 }).configHash).not.toBe(
    fingerprintOf({}).configHash,
  );
  expect(fingerprintOf({ piBatch: false, piWindowTokens: 30_000 }).configHash).not.toBe(
    fingerprintOf({ piBatch: false }).configHash,
  );
});

it("shifts configHash only for a non-default thinking level", () => {
  expect(fingerprintOf({ piThinking: "low" }).configHash).toBe(fingerprintOf({}).configHash);
  expect(fingerprintOf({ piThinking: "off" }).configHash).not.toBe(fingerprintOf({}).configHash);
});

it("shifts configHash only for a non-default excerpt mask width", () => {
  const legacy = fingerprintOf({});
  // Absent and an explicit default are the same run: caches and resume
  // records written before the setting existed stay valid.
  expect(fingerprintOf({ maskEdge: 2 }).configHash).toBe(legacy.configHash);
  const one = fingerprintOf({ maskEdge: 1 }).configHash;
  const zero = fingerprintOf({ maskEdge: 0 }).configHash;
  expect(one).not.toBe(legacy.configHash);
  expect(zero).not.toBe(legacy.configHash);
  expect(zero).not.toBe(one);
  // The snapshot itself is unchanged: the width only enters the hash.
  expect(fingerprintOf({ maskEdge: 0 }).request).toEqual(legacy.request);
});
