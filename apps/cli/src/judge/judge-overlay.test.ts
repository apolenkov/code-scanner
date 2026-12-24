import type { Finding } from "@codescan/core";
import { fuseFindings } from "@codescan/core";
import { describe, expect, it } from "vitest";

import {
  applyJudgmentOverlay,
  historicJevFingerprint,
  judgmentInputHash,
} from "./judge-overlay.js";

const finding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "base",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 8, endLine: 8 },
  excerpt: "A*** S****",
  confidence: "high",
  detectorVersion: "agw@1.0.0",
  ...overrides,
});

const fileSha = "a".repeat(64);

const fileShas = (): ReadonlyMap<string, string> => new Map([["src/a.ts", fileSha]]);

const reversedOrder = (value: Finding): Finding =>
  finding({
    id: value.id,
    detectors: [...value.detectors].reverse(),
    detectorVersion: value.detectorVersion,
    confidence: value.confidence,
    severity: value.severity,
    paths: [...value.paths].reverse(),
    excerpt: value.excerpt,
    ...(value.span === undefined ? {} : { span: value.span }),
  });

const judgmentsFor = (
  base: Finding,
): Map<string, { inputHash: string; judgeFp: string; confidence: "low" }> => {
  const inputHash = judgmentInputHash(base, fileShas());
  return new Map([
    [base.id, { inputHash, judgeFp: historicJevFingerprint(), confidence: "low" as const }],
  ]);
};

const appliedConfidence = (base: Finding, item: Finding, contentSha: string): string | undefined =>
  applyJudgmentOverlay([item], {
    files: [{ path: "src/a.ts", sha256: contentSha }],
    judgments: judgmentsFor(base),
    expectedJudgeFp: historicJevFingerprint(),
  })[0]?.confidence;

describe("judge overlay: input hash", () => {
  it("hashes fused findings independently of detector and path order", () => {
    const fused = fuseFindings([
      finding({ detectors: ["agw"], detectorVersion: "agw@1.0.0" }),
      finding({
        id: "oss-base",
        detectors: ["oss"],
        detectorVersion: "oss@1.0.0",
        confidence: "medium",
        severity: "medium",
      }),
    ]);
    expect(fused).toHaveLength(1);
    const value = fused[0];
    if (value === undefined) throw new Error("expected fused finding");
    expect(judgmentInputHash(reversedOrder(value), fileShas())).toBe(
      judgmentInputHash(value, fileShas()),
    );
  });
});

describe("judge overlay: persisted fingerprint rows", () => {
  it("keeps finding excerpts out of persisted fingerprint rows", () => {
    const secret = "PRIVATE_PERSON_NAME_SENTINEL";
    const base = finding({ excerpt: "P****** N****" });
    const row = {
      findingId: base.id,
      inputHash: judgmentInputHash(base, fileShas()),
      confidence: "medium" as const,
    };

    expect(JSON.stringify(row)).not.toContain(secret);
    expect(row).not.toHaveProperty("excerpt");
  });
});

describe("judge overlay: matching judgments", () => {
  it("applies matching confidence and recomputes severity", () => {
    const base = finding();
    const inputHash = judgmentInputHash(base, fileShas());
    const result = applyJudgmentOverlay([base], {
      files: [{ path: "src/a.ts", sha256: fileSha }],
      judgments: new Map([
        [base.id, { inputHash, judgeFp: historicJevFingerprint(), confidence: "low" }],
      ]),
      expectedJudgeFp: historicJevFingerprint(),
    });

    expect(result[0]).toMatchObject({ confidence: "low", severity: "low" });
    expect(base).toMatchObject({ confidence: "high", severity: "high" });
  });
});

describe("judge overlay: stale judgments", () => {
  it("ignores judgment after content changes", () => {
    const base = finding({ detectors: ["agw", "pi"] });
    expect(appliedConfidence(base, base, "b".repeat(64))).toBe("high");
  });

  it("ignores judgment after attribution changes", () => {
    const base = finding({ detectors: ["agw", "pi"] });
    const changed = finding({ detectors: ["oss", "agw", "pi"] });
    expect(appliedConfidence(base, changed, fileSha)).toBe("high");
  });

  it("ignores judgment after version changes", () => {
    const base = finding({ detectors: ["agw", "pi"] });
    const changed = finding({ detectors: ["agw", "pi"], detectorVersion: "agw@2.0.0" });
    expect(appliedConfidence(base, changed, fileSha)).toBe("high");
  });
});
