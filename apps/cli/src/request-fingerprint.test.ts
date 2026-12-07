// The Pi batch mode (default-on since ADR 0011) is a different detector
// identity: its
// `+batch` version suffix must surface in the resume fingerprint's
// `detectors` list and shift `configHash` (through the default
// provenance's detectorVersion), so a non-batch scan never resumes into
// a batch one. Golden pins live in request-fingerprint.golden.test.ts.

import { describe, expect, it } from "vitest";

import { buildRequestFingerprint } from "./request-fingerprint.js";
import type { ResolvedInput } from "./scan-input.js";
import type { BuiltDetectors } from "./wire-detectors.js";

const resolved = (): ResolvedInput => ({
  config: {
    streams: ["pi"],
    maxFileBytes: 1_048_576,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: true,
    cacheDir: ".code-scanner-cache",
    reveal: false,
    noFail: false,
    piBatch: false,
    customDetectors: [],
  },
  customSpecs: [],
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: [],
  roster: [],
  piGateStatus: { enabled: false, reason: "no-address" },
  gateNotices: [],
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
  it("the +batch version lands in detectors and shifts configHash", () => {
    const base = buildRequestFingerprint(resolved(), piDetector("pi@0.7.0:m"), {
      env,
    });
    const batched = buildRequestFingerprint(
      resolved(),
      piDetector("pi@0.7.0:m+batch"),
      { env },
    );
    expect(base.request.detectors).toEqual(["pi@0.7.0:m"]);
    expect(batched.request.detectors).toEqual(["pi@0.7.0:m+batch"]);
    expect(batched.configHash).not.toBe(base.configHash);
  });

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
    expect(
      fingerprint({ piBatch: true, piBatchMaxInputTokens: 9000 }),
    ).not.toBe(on);
    // Limits without the mode are inert: the hash stays as it was.
    expect(fingerprint({ piBatchMaxFiles: 64 })).toBe(fingerprint({}));
  });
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

describe("gate identity in the fingerprint", () => {
  const withGate = (model: string, gateVersion: string) => {
    const base = resolved();
    return buildRequestFingerprint(
      {
        ...base,
        config: {
          ...base.config,
          piGate: {
            url: "http://127.0.0.1:9",
            model,
            threshold: 0.5,
            timeoutMs: 1000,
          },
        },
      },
      {
        ...piDetector("pi@0.7.0:m"),
        piGate: {
          version: gateVersion,
          concurrency: 1,
          timeoutMs: 1000,
          classify: () =>
            Promise.resolve({ status: "scored", score: 0.9 } as const),
        },
      },
      { env: {} },
    ).configHash;
  };

  it("stores an accepted gate address verbatim, with no normalisation", () => {
    const base = resolved();
    const url = "http://127.0.0.1:8009/v1";
    const { request } = buildRequestFingerprint(
      {
        ...base,
        config: {
          ...base.config,
          piGate: { url, model: "m1", threshold: 0.5, timeoutMs: 1000 },
        },
      },
      {
        ...piDetector("pi@0.7.0:m"),
        piGate: {
          version: "pi-gate@1.0.0:m1:laya-questions-2",
          concurrency: 1,
          timeoutMs: 1000,
          classify: () =>
            Promise.resolve({ status: "scored", score: 0.9 } as const),
        },
      },
      { env: {} },
    );
    expect(request.piGate?.url).toBe(url);
  });

  it("changes configHash when the gate model or question set changes", () => {
    const baseline = withGate("m1", "pi-gate@1.0.0:m1:laya-questions-2");
    // A different model, and a different question set: both must invalidate
    // cache keys and the resume fingerprint (spec pi-classifier-gate).
    expect(withGate("m2", "pi-gate@1.0.0:m2:laya-questions-2")).not.toBe(
      baseline,
    );
    expect(withGate("m1", "pi-gate@1.0.0:m1:laya-questions-3")).not.toBe(
      baseline,
    );
  });

  it("changes configHash when the deployment pin is set", () => {
    const unpinned = withGate("m1", "pi-gate@1.0.0:m1:laya-questions-2");
    const base = resolved();
    const pinned = buildRequestFingerprint(
      {
        ...base,
        config: {
          ...base.config,
          piGate: {
            url: "http://127.0.0.1:9",
            model: "m1",
            threshold: 0.5,
            timeoutMs: 1000,
            modelRevision: "rev-1",
            routeFingerprint: "route-1",
          },
        },
      },
      {
        ...piDetector("pi@0.7.0:m"),
        piGate: {
          version: "pi-gate@1.0.0:m1:laya-questions-2",
          concurrency: 1,
          timeoutMs: 1000,
          classify: () =>
            Promise.resolve({ status: "scored", score: 0.9 } as const),
        },
      },
      { env: {} },
    ).configHash;
    expect(pinned).not.toBe(unpinned);
  });

  it("carries the pre-default hash alongside the gated one", () => {
    const ungated = buildRequestFingerprint(
      resolved(),
      piDetector("pi@0.7.0:m"),
      {
        env: {},
      },
    );
    const base = resolved();
    const gated = buildRequestFingerprint(
      {
        ...base,
        config: {
          ...base.config,
          piGate: {
            url: "http://127.0.0.1:9",
            model: "m1",
            threshold: 0.5,
            timeoutMs: 1000,
          },
        },
      },
      {
        ...piDetector("pi@0.7.0:m"),
        piGate: {
          version: "pi-gate@1.0.0:m1:laya-questions-2",
          concurrency: 1,
          timeoutMs: 1000,
          classify: () =>
            Promise.resolve({ status: "scored", score: 0.9 } as const),
        },
      },
      { env: {} },
    );
    // The jump detector relies on exactly this: the folded-out hash is
    // byte-identical to what the pre-default build recorded (ADR 0014).
    expect(gated.configHash).not.toBe(ungated.configHash);
    expect(gated.configHashWithoutGate).toBe(ungated.configHash);
    expect(ungated.configHashWithoutGate).toBe(ungated.configHash);
  });

  it("keeps the hash unchanged when no gate is configured", () => {
    const withoutGate = buildRequestFingerprint(
      resolved(),
      piDetector("pi@0.7.0:m"),
      { env: {} },
    ).configHash;
    expect(withoutGate).toBe(
      buildRequestFingerprint(resolved(), piDetector("pi@0.7.0:m"), {
        env: {},
      }).configHash,
    );
  });
});
