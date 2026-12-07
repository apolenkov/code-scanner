import { describe, expect, it } from "vitest";

import { streamConfigHash } from "./stream-config-hash.js";

const base = {
  streams: ["oss", "agw"],
  ossTools: ["gitleaks", "fio"],
  internalDomains: ["corp.example"],
  roster: ["Иванов Иван"],
  customSpecs: [],
  maxFileBytes: 1024,
} as const;

describe("streamConfigHash canonicalization", () => {
  it("ignores duplicates in stream and domain lists", () => {
    const deduped = streamConfigHash({ ...base });
    const noisy = streamConfigHash({
      ...base,
      streams: ["oss", "agw", "oss"],
      internalDomains: ["corp.example", "corp.example"],
      roster: ["Иванов Иван", "Иванов Иван"],
      ossTools: ["fio", "gitleaks", "fio"],
    });
    // Two runs that behave identically must not get different cache keys.
    expect(noisy).toBe(deduped);
  });

  it("is insensitive to the provenance key order", () => {
    const provenance = {
      providerId: "gateway",
      modelId: "Qwen",
      modelRevision: "release-1",
      routeFingerprint: "route-1",
      detectorVersion: "pi@0.7.0",
      contractVersion: "pi-review-v1",
    } as const;
    const reordered = {
      contractVersion: "pi-review-v1",
      detectorVersion: "pi@0.7.0",
      routeFingerprint: "route-1",
      modelRevision: "release-1",
      modelId: "Qwen",
      providerId: "gateway",
    } as const;
    expect(streamConfigHash({ ...base, piReviewProvenance: reordered })).toBe(
      streamConfigHash({ ...base, piReviewProvenance: provenance }),
    );
  });
});

describe("streamConfigHash — piGate identity", () => {
  const gate = {
    url: "http://127.0.0.1:8009",
    model: "kev-latest",
    threshold: 0.2,
    questionsVersion: "laya-questions-2",
    timeoutMs: 30_000,
  } as const;

  it("absorbs the deployment pin into the hash", () => {
    const unpinned = streamConfigHash({ ...base, piGate: gate });
    const pinned = streamConfigHash({
      ...base,
      piGate: { ...gate, modelRevision: "rev-1", routeFingerprint: "route-1" },
    });
    expect(pinned).not.toBe(unpinned);
    expect(
      streamConfigHash({
        ...base,
        piGate: {
          ...gate,
          modelRevision: "rev-2",
          routeFingerprint: "route-1",
        },
      }),
    ).not.toBe(pinned);
  });
});

describe("streamConfigHash pi window", () => {
  it("keeps the legacy hash without the key and splits explicit windows", () => {
    const legacy = streamConfigHash({ ...base });
    const narrow = streamConfigHash({ ...base, piWindowTokens: 30_000 });
    expect(narrow).not.toBe(legacy);
    expect(streamConfigHash({ ...base, piWindowTokens: 64_000 })).not.toBe(
      narrow,
    );
  });
});

describe("streamConfigHash pi thinking level", () => {
  it("keeps the legacy hash for the default level and splits other levels", () => {
    const legacy = streamConfigHash({ ...base });
    expect(streamConfigHash({ ...base, piThinking: "low" })).toBe(legacy);
    const off = streamConfigHash({ ...base, piThinking: "off" });
    expect(off).not.toBe(legacy);
    expect(streamConfigHash({ ...base, piThinking: "high" })).not.toBe(off);
  });
});

describe("streamConfigHash mask edge", () => {
  it("keeps the legacy hash for the default width and splits the others", () => {
    const legacy = streamConfigHash({ ...base });
    // Absent, explicit default: the same fingerprint, so caches and resume
    // records of earlier runs stay valid.
    expect(streamConfigHash({ ...base, maskEdge: 2 })).toBe(legacy);
    const one = streamConfigHash({ ...base, maskEdge: 1 });
    const zero = streamConfigHash({ ...base, maskEdge: 0 });
    expect(one).not.toBe(legacy);
    expect(zero).not.toBe(legacy);
    expect(zero).not.toBe(one);
  });

  it("is stable per width", () => {
    expect(streamConfigHash({ ...base, maskEdge: 0 })).toBe(
      streamConfigHash({ ...base, maskEdge: 0 }),
    );
  });
});
