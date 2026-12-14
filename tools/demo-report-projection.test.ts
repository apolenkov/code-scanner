// Tests for demo finding projection and raw-context removal.
import { describe, expect, it } from "vitest";

import { summarizeDemoRun } from "./demo-report.js";

const summarizeFinding = (finding: Record<string, unknown>) =>
  summarizeDemoRun({
    mode: "local",
    gitSha: "synthetic-sha",
    expectedPaths: ["sample.txt"],
    contentGroupCount: 1,
    pathHashes: { "sample.txt": "synthetic-hash" },
    summary: {
      exitReason: "completed",
      counts: { files: 1, findings: 1 },
      coverage: { oss: { checked: 1, skipped: 0, errors: 0 } },
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
    },
    findingsDocument: {
      schemaVersion: 2,
      files: [{ path: "sample.txt", verdict: "flagged" }],
      findings: [{ id: "synthetic-finding", detectors: ["oss"], ...finding }],
    },
  }).findings[0];

const provenance = {
  providerId: "gateway",
  modelId: "synthetic-model",
  modelRevision: "unknown",
  routeFingerprint: "unknown",
  detectorVersion: "pi@test",
  contractVersion: "pi-review-v1",
};
const span = { startLine: 2, endLine: 4 };
const review = {
  sourceId: "source-1",
  findingId: "synthetic-finding",
  sourceDetector: "oss",
  verdict: "confirm",
  reason: "supported",
  span,
  provenance,
};

describe("demo finding projection", () => {
  it("keeps only approved span and review fields at every nesting level", () => {
    const raw = {
      excerpt: "synthetic-raw-context",
      context: { text: "synthetic-raw-context" },
    };
    const finding = summarizeFinding({
      ...raw,
      span: { ...span, ...raw },
      piReviews: [
        {
          ...review,
          ...raw,
          span: { ...span, ...raw },
          provenance: { ...provenance, ...raw },
        },
      ],
    });
    expect(finding).toEqual({
      id: "synthetic-finding",
      detectors: ["oss"],
      engines: [],
      span,
      piReviews: [review],
    });
    expect(JSON.stringify(finding)).not.toContain("synthetic-raw-context");
  });
});

describe("demo finding span projection", () => {
  it.each([
    null,
    "raw-context",
    { startLine: "2", endLine: 4 },
    { startLine: 4, endLine: 2 },
    { startLine: 0, endLine: 2 },
  ])("omits malformed spans: %s", (invalidSpan) => {
    expect(summarizeFinding({ span: invalidSpan })).not.toHaveProperty("span");
  });
});

describe("demo finding review projection", () => {
  it.each(
    [
      null,
      "raw-context",
      [null],
      [{ ...review, reason: "synthetic-raw-context" }],
      [{ ...review, verdict: "synthetic-raw-context" }],
      [{ ...review, sourceId: { excerpt: "synthetic-raw-context" } }],
      [{ ...review, span: { startLine: "2", endLine: 4 } }],
      [
        {
          ...review,
          provenance: {
            ...provenance,
            modelId: { excerpt: "synthetic-raw-context" },
          },
        },
      ],
    ].map((piReviews) => ({ piReviews })),
  )("omits malformed reviews without copying raw context: $piReviews", ({ piReviews }) => {
    expect(summarizeFinding({ piReviews })?.piReviews).toEqual([]);
  });
});
