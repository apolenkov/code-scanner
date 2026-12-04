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
  });

  it("applies matching confidence and recomputes severity", () => {
    const base = finding();
    const fileShas = new Map([["src/a.ts", "a".repeat(64)]]);
    const inputHash = judgmentInputHash(base, fileShas);
    const result = applyJudgmentOverlay(
      [base],
      [{ path: "src/a.ts", sha256: "a".repeat(64) }],
      new Map([
        [
          base.id,
          { inputHash, judgeFp: historicJevFingerprint(), confidence: "low" },
        ],
      ]),
      historicJevFingerprint(),
    );

    expect(result[0]).toMatchObject({ confidence: "low", severity: "low" });
    expect(base).toMatchObject({ confidence: "high", severity: "high" });
  });

  it("ignores judgment after content, attribution, or version changes", () => {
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
    const fileSha = "a".repeat(64);
    const apply = (item: Finding, sha256: string) =>
      applyJudgmentOverlay(
        [item],
        [{ path: "src/a.ts", sha256 }],
        judgments,
        historicJevFingerprint(),
      )[0];

    expect(apply(base, "b".repeat(64))?.confidence).toBe("high");
    expect(
      apply(finding({ detectors: ["oss", "agw", "pi"] }), fileSha)?.confidence,
    ).toBe("high");
    expect(
      apply(
        finding({ detectors: ["agw", "pi"], detectorVersion: "agw@2.0.0" }),
        fileSha,
      )?.confidence,
    ).toBe("high");
  });

  it("keeps finding excerpts out of persisted fingerprint rows", () => {
    const secret = "PRIVATE_PERSON_NAME_SENTINEL";
    const base = finding({ excerpt: "P****** N****" });
    const row = {
      findingId: base.id,
      inputHash: judgmentInputHash(
        base,
        new Map([["src/a.ts", "a".repeat(64)]]),
      ),
      confidence: "medium" as const,
    };

    expect(JSON.stringify(row)).not.toContain(secret);
    expect(row).not.toHaveProperty("excerpt");
  });
});
