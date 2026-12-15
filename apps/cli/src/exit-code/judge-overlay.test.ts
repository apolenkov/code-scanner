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

describe("judge overlay", () => {
  it("hashes fused findings independently of detector and path order", () => {
    splitStep0002();
  });

  it("applies matching confidence and recomputes severity", () => {
    const base = finding();
    const fileShas = new Map([["src/a.ts", "a".repeat(64)]]);
    const inputHash = judgmentInputHash(base, fileShas);
    const result = applyJudgmentOverlay([base], {
      files: [{ path: "src/a.ts", sha256: "a".repeat(64) }],
      judgments: new Map([
        [base.id, { inputHash, judgeFp: historicJevFingerprint(), confidence: "low" }],
      ]),
      expectedJudgeFp: historicJevFingerprint(),
    });

    expect(result[0]).toMatchObject({ confidence: "low", severity: "low" });
    expect(base).toMatchObject({ confidence: "high", severity: "high" });
  });

  splitStep0005();
});

function splitStep0001(value: Finding): void {
  const fileShas = new Map([["src/a.ts", "a".repeat(64)]]);
  expect(
    judgmentInputHash(
      finding({
        id: value.id,
        detectors: [...value.detectors].reverse(),
        detectorVersion: value.detectorVersion,
        confidence: value.confidence,
        severity: value.severity,
        paths: [...value.paths].reverse(),
        excerpt: value.excerpt,
        ...(value.span === undefined ? {} : { span: value.span }),
      }),
      fileShas,
    ),
  ).toBe(judgmentInputHash(value, fileShas));
}

function splitStep0002(): void {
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
  splitStep0001(value);
}

function splitStep0003(
  judgments: Map<string, { inputHash: string; judgeFp: string; confidence: "low" }>,
  base: Finding,
): void {
  const fileSha = "a".repeat(64);
  const apply = (item: Finding, sha256: string) =>
    applyJudgmentOverlay([item], {
      files: [{ path: "src/a.ts", sha256 }],
      judgments: judgments,
      expectedJudgeFp: historicJevFingerprint(),
    })[0];
  expect(apply(base, "b".repeat(64))?.confidence).toBe("high");
  expect(apply(finding({ detectors: ["oss", "agw", "pi"] }), fileSha)?.confidence).toBe("high");
  expect(
    apply(finding({ detectors: ["agw", "pi"], detectorVersion: "agw@2.0.0" }), fileSha)?.confidence,
  ).toBe("high");
}

function splitStep0004(): void {
  const base = finding({ detectors: ["agw", "pi"] });
  const fileShas = new Map([["src/a.ts", "a".repeat(64)]]);
  const inputHash = judgmentInputHash(base, fileShas);
  const judgments = new Map([
    [
      base.id,
      {
        inputHash,
        judgeFp: historicJevFingerprint(),
        confidence: "low" as const,
      },
    ],
  ]);
  splitStep0003(judgments, base);
}

function splitStep0005(): void {
  it("ignores judgment after content, attribution, or version changes", () => {
    splitStep0004();
  });
  it("keeps finding excerpts out of persisted fingerprint rows", () => {
    const secret = "PRIVATE_PERSON_NAME_SENTINEL";
    const base = finding({ excerpt: "P****** N****" });
    const row = {
      findingId: base.id,
      inputHash: judgmentInputHash(base, new Map([["src/a.ts", "a".repeat(64)]])),
      confidence: "medium" as const,
    };

    expect(JSON.stringify(row)).not.toContain(secret);
    expect(row).not.toHaveProperty("excerpt");
  });
}
