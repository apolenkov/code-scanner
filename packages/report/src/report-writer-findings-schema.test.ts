// Tests for the findings.json schema v2 report fields and Pi metadata.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  FileVerdict,
  Finding,
  PiCoverageSummary,
  PiFindingReview,
  PiReviewProvenance,
} from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import {
  makeFinding,
  makeSummary,
  PI_DISABLED,
  registerCleanup,
  tempDir,
} from "./report-writer.fixture.js";
import { REPORT_JSON_MARKER, writeReport } from "./report-writer.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./report-writer.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);
registerCleanup();

const piCoverage: PiCoverageSummary = {
  mode: "triage",
  threshold: 0.3,
  eligible: 4,
  selected: 3,
  checked: 1,
  notSelected: 1,
  errors: 1,
  technicalSkipped: 1,
  calls: 1,
};

const piProvenance: PiReviewProvenance = {
  providerId: "relay",
  modelId: "pi-model",
  modelRevision: "unknown",
  routeFingerprint: "route-9f4e",
  detectorVersion: "pi@1",
  contractVersion: "pi-review-v1",
};

const embeddedJson = (html: string): Record<string, unknown> => {
  const open = "<script>";
  const close = "</script>";
  return JSON.parse(html.slice(html.indexOf(open) + open.length, html.indexOf(close))) as Record<
    string,
    unknown
  >;
};

const schemaReview = (findingId: string): PiFindingReview => ({
  sourceId: "pi-0",
  findingId,
  sourceDetector: "oss",
  verdict: "confirm",
  reason: "supported",
  span: { startLine: 1, endLine: 1 },
  provenance: {
    providerId: "relay",
    modelId: "pi-model",
    modelRevision: "unknown",
    routeFingerprint: "unknown",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  },
});

const primaryFiles = (baseId: string): readonly FileVerdict[] => [
  {
    path: "a.ts",
    verdict: "flagged",
    findingIds: [baseId],
    piStatus: "checked",
    piReason: "agw-oss-finding",
  },
  {
    path: "b.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "not-selected",
    piReason: "pi-not-selected",
  },
];

const secondaryFiles = (): readonly FileVerdict[] => [
  {
    path: "c.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
  },
  {
    path: "d.ts",
    verdict: "error",
    code: "pi-timeout",
    findingIds: [],
    piStatus: "error",
    piReason: "pi-error",
  },
];

const assertFindingsDocument = async (dir: string, review: PiFindingReview): Promise<void> => {
  const doc = JSON.parse(await readFile(join(dir, "findings.json"), "utf8")) as {
    schemaVersion: number;
    findings: { piReviews?: readonly PiFindingReview[] }[];
    files: { piStatus?: string; piReason?: string }[];
    piCoverage?: PiCoverageSummary;
    piProvenance?: PiReviewProvenance | null;
  };
  expect(doc.schemaVersion).toBe(2);
  expect(doc.piCoverage).toEqual(piCoverage);
  expect(doc).not.toHaveProperty("layaAssessments");
  // Enabled-but-unattested Pi keeps the literal "unknown" revision —
  // the writer must not coerce it to null or invent a value.
  expect(doc.piProvenance).toEqual(piProvenance);
  expect(doc.piProvenance?.modelRevision).toBe("unknown");
  expect(doc.findings[0]?.piReviews).toEqual([review]);
  // Per-path Pi state survives verbatim — not-selected, technical-skip
  // and error are completed/terminal states, never implied "checked".
  expect(doc.files.map((f) => [f.piStatus, f.piReason])).toEqual([
    ["checked", "agw-oss-finding"],
    ["not-selected", "pi-not-selected"],
    ["technical-skip", "pi-file-cap"],
    ["error", "pi-error"],
  ]);
};

const assertSummaryAndEmbedded = async (dir: string): Promise<void> => {
  const summary = JSON.parse(await readFile(join(dir, "summary.json"), "utf8")) as {
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  };
  expect(summary.piCoverage).toEqual(piCoverage);
  expect(summary.piProvenance).toEqual(piProvenance);

  // The embedded viewer payload carries the same v2 fields.
  const embedded = embeddedJson(await readFile(join(dir, "index.html"), "utf8"));
  expect(embedded.schemaVersion).toBe(2);
  expect(embedded.piCoverage).toEqual(piCoverage);
  expect(embedded).not.toHaveProperty("layaAssessments");
  expect(embedded.piProvenance).toEqual(piProvenance);
  expect(embedded).toMatchObject({
    summary: { piCoverage, piProvenance },
  });
};

const retainsPiFieldsTest = (): void => {
  it("retains piCoverage, piProvenance, per-file pi state and piReviews verbatim", async () => {
    const dir = await tempDir();
    const base = makeFinding("a.ts", "credential-secret", { line: 1, excerpt: "x" });
    const review = schemaReview(base.id);
    const finding: Finding = { ...base, piReviews: [review] };
    const files: readonly FileVerdict[] = [...primaryFiles(base.id), ...secondaryFiles()];

    await writeReport(dir, {
      findings: [finding],
      files,
      summary: makeSummary({ piCoverage, piProvenance }),
      htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
      target: "/repo",
      pi: { piCoverage, piProvenance },
    });

    await assertFindingsDocument(dir, review);
    await assertSummaryAndEmbedded(dir);
  });
};

const nullProvenanceTest = (): void => {
  it("keeps an explicit null piProvenance for a Pi-disabled run", async () => {
    const dir = await tempDir();
    await writeReport(dir, {
      findings: [],
      files: [],
      summary: makeSummary(),
      htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
      target: "/repo",
      pi: PI_DISABLED,
    });

    const doc = JSON.parse(await readFile(join(dir, "findings.json"), "utf8")) as Record<
      string,
      unknown
    >;
    // Present and null — not omitted: provenance is a required v2 field
    // whose only legal absence marker is the Pi-disabled null.
    expect(Object.hasOwn(doc, "piProvenance")).toBe(true);
    expect(doc.piProvenance).toBeNull();
    expect(doc.piCoverage).toEqual(PI_DISABLED.piCoverage);
    expect(doc).not.toHaveProperty("layaAssessments");

    const embedded = embeddedJson(await readFile(join(dir, "index.html"), "utf8"));
    expect(Object.hasOwn(embedded, "piProvenance")).toBe(true);
    expect(embedded.piProvenance).toBeNull();

    const sarif = JSON.parse(await readFile(join(dir, "findings.sarif"), "utf8")) as {
      runs: { properties?: { piProvenance?: unknown } }[];
    };
    expect(sarif.runs[0]?.properties?.piProvenance).toBeNull();
  });
};

describe("findings.json schema v2", () => {
  retainsPiFieldsTest();
  nullProvenanceTest();
});
