import { describe, expect, it } from "vitest";

import type { Finding } from "./finding.js";
import {
  isFindingSpan,
  parsePiReviewProvenance,
  stableFindingId,
} from "./finding.js";

describe("isFindingSpan", () => {
  it("accepts exactly startLine/endLine and rejects extra fields", () => {
    expect(isFindingSpan({ startLine: 1, endLine: 2 })).toBe(true);
    expect(isFindingSpan({ startLine: 1, endLine: 2, rawText: "s" })).toBe(
      false,
    );
    expect(isFindingSpan({ startLine: 2, endLine: 1 })).toBe(false);
  });
});

describe("stableFindingId", () => {
  it("is the first 16 hex chars of sha256(path,kind,startLine,detector)", () => {
    // Vector computed with node:crypto over the canonical input tuple.
    expect(stableFindingId("src/a.ts", "person-name", 3, "oss")).toBe(
      "1342f68e9c611e7f",
    );
    expect(stableFindingId("README.md", "credential-secret", 42, "pi")).toBe(
      "0a46bf48cbf3edd7",
    );
  });

  it("is deterministic", () => {
    const args = ["src/b.ts", "internal-domain", 7, "agw"] as const;
    expect(stableFindingId(...args)).toBe(stableFindingId(...args));
  });

  it("returns 16 lowercase hex characters", () => {
    expect(stableFindingId("f", "agw-entity", 0, "oss")).toMatch(
      /^[0-9a-f]{16}$/,
    );
  });

  it("changes when any input component changes", () => {
    const base = stableFindingId("src/a.ts", "person-name", 3, "oss");
    expect(stableFindingId("src/b.ts", "person-name", 3, "oss")).not.toBe(base);
    expect(stableFindingId("src/a.ts", "agw-entity", 3, "oss")).not.toBe(base);
    expect(stableFindingId("src/a.ts", "person-name", 4, "oss")).not.toBe(base);
    expect(stableFindingId("src/a.ts", "person-name", 3, "pi")).not.toBe(base);
  });

  it("does not collide on separator tricks across components", () => {
    // ("a:b", "c") must not equal ("a", "b:c") style ambiguity — the input is
    // serialized structurally, not concatenated with a plain delimiter.
    const left = stableFindingId("a:b", "person-name", 12, "oss");
    const right = stableFindingId("a", "person-name", 120, "oss");
    expect(left).not.toBe(right);
  });
});

describe("Finding", () => {
  it("round-trips through JSON identically (span present)", () => {
    const finding: Finding = {
      id: stableFindingId("src/a.ts", "person-name", 3, "oss"),
      paths: ["src/a.ts", "docs/copy.md"],
      kind: "person-name",
      detectors: ["oss", "pi"],
      severity: "high",
      span: { startLine: 3, endLine: 3 },
      excerpt: "Iv…v:7",
      confidence: "medium",
      detectorVersion: "oss-regex@1.0.0",
    };
    expect(JSON.parse(JSON.stringify(finding))).toEqual(finding);
  });

  it("round-trips through JSON identically (file-level, no span)", () => {
    const finding: Finding = {
      id: stableFindingId("src/b.ts", "credential-secret", 0, "oss"),
      paths: ["src/b.ts"],
      kind: "credential-secret",
      detectors: ["oss"],
      severity: "high",
      excerpt: "gh…4:12",
      confidence: "high",
      detectorVersion: "gitleaks@8.28.0",
    };
    expect(JSON.parse(JSON.stringify(finding))).toEqual(finding);
  });
});

describe("parsePiReviewProvenance", () => {
  const valid = {
    providerId: "p",
    modelId: "m",
    modelRevision: "unknown",
    routeFingerprint: "r",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  };

  it("returns a fresh copy of a valid value", () => {
    const parsed = parsePiReviewProvenance(valid);
    expect(parsed).toEqual(valid);
    expect(parsed).not.toBe(valid);
  });

  it.each([
    ["extra key", { ...valid, extra: "y" }],
    ["missing key", { providerId: "p" }],
    ["unsafe identity", { ...valid, modelId: "bad id!" }],
    ["unknown contract", { ...valid, contractVersion: "v2" }],
    ["array", []],
    ["null", null],
  ])("rejects %s", (_name, value) => {
    expect(parsePiReviewProvenance(value)).toBeUndefined();
  });
});
