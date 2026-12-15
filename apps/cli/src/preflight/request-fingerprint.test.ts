// The Pi batch mode (default-on since ADR 0011) is a different detector
// identity: its
// `+batch` version suffix must surface in the resume fingerprint's
// `detectors` list and shift `configHash` (through the default
// provenance's detectorVersion), so a non-batch scan never resumes into
// a batch one. Golden pins live in request-fingerprint.golden.test.ts.

import { describe, expect, it } from "vitest";

import type { ResolvedInput } from "../scan-command/scan-input.js";
import type { BuiltDetectors } from "../stream-activity/wire-detectors.js";
import { buildRequestFingerprint } from "./request-fingerprint.js";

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

describe("request fingerprint — pi batch identity", () => {
  caseStep0001();
  caseStep0002();
});

describe("pi window in the fingerprint", () => {
  it("shifts configHash only when piWindowTokens is set, batch mode or not", () => {
    const fingerprint = (config: Partial<ResolvedInput["config"]>) =>
      buildRequestFingerprint(
        { ...resolved(), config: { ...resolved().config, ...config } },
        piDetector("pi@0.7.0:m"),
        { env },
      ).configHash;
    expect(fingerprint({ piWindowTokens: 30_000 })).not.toBe(fingerprint({}));
    expect(fingerprint({ piBatch: false, piWindowTokens: 30_000 })).not.toBe(
      fingerprint({ piBatch: false }),
    );
  });
});

describe("pi thinking level in the fingerprint", () => {
  it("shifts configHash only for a non-default level", () => {
    const fingerprint = (config: Partial<ResolvedInput["config"]>) =>
      buildRequestFingerprint(
        { ...resolved(), config: { ...resolved().config, ...config } },
        piDetector("pi@0.7.0:m"),
        { env },
      ).configHash;
    expect(fingerprint({ piThinking: "low" })).toBe(fingerprint({}));
    expect(fingerprint({ piThinking: "off" })).not.toBe(fingerprint({}));
  });
});

describe("excerpt mask width in the fingerprint", () => {
  it("shifts configHash only for a non-default width", () => {
    const fingerprint = (config: Partial<ResolvedInput["config"]>) =>
      buildRequestFingerprint(
        { ...resolved(), config: { ...resolved().config, ...config } },
        piDetector("pi@0.7.0:m"),
        { env },
      );
    const legacy = fingerprint({});
    // Absent and an explicit default are the same run: caches and resume
    // records written before the setting existed stay valid.
    expect(fingerprint({ maskEdge: 2 }).configHash).toBe(legacy.configHash);
    const one = fingerprint({ maskEdge: 1 }).configHash;
    const zero = fingerprint({ maskEdge: 0 }).configHash;
    expect(one).not.toBe(legacy.configHash);
    expect(zero).not.toBe(legacy.configHash);
    expect(zero).not.toBe(one);
    // The snapshot itself is unchanged: the width only enters the hash.
    expect(fingerprint({ maskEdge: 0 }).request).toEqual(legacy.request);
  });
});

function caseStep0001(): void {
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
}

function caseStep0002(): void {
  it("batch limits shift configHash only while the mode is on", () => {
    const fingerprint = (config: Partial<ResolvedInput["config"]>) =>
      buildRequestFingerprint(
        { ...resolved(), config: { ...resolved().config, ...config } },
        piDetector("pi@0.7.0:m+batch"),
        { env },
      ).configHash;
    const on = fingerprint({ piBatch: true });
    expect(fingerprint({ piBatch: true, piBatchMaxFiles: 64 })).not.toBe(on);
    expect(fingerprint({ piBatch: true, piBatchMaxFiles: 64 })).not.toBe(
      fingerprint({ piBatch: true, piBatchMaxFiles: 5 }),
    );
    expect(fingerprint({ piBatch: true, piBatchMaxInputTokens: 9000 })).not.toBe(on);
    // Limits without the mode are inert: the hash stays as it was.
    expect(fingerprint({ piBatchMaxFiles: 64 })).toBe(fingerprint({}));
  });
}
