import type {
  FileVerdict,
  PiCoverageSummary,
  PiReportData,
  ScanOutcome,
} from "@codescan/core";
import { normalizeFinding } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { buildSummary } from "./summary.js";

const zeroCoverage = { checked: 0, skipped: 0, errors: 0 } as const;
const coverage = {
  agw: zeroCoverage,
  pi: zeroCoverage,
  oss: zeroCoverage,
  laya: zeroCoverage,
};

/** Pi-disabled run: zero eligibility counters and the mandated null
 * provenance — the caller states this, the summary passes it through. */
const PI_DISABLED: PiReportData = {
  piCoverage: {
    mode: "full",
    eligible: 0,
    selected: 0,
    checked: 0,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 0,
  },
  piProvenance: null,
};

const outcome: ScanOutcome = {
  findings: [],
  files: [],
  coverage,
  diagnostics: [],
  usage: { piTokens: { input: 0, output: 0 }, piCalls: 0, piAttempts: 0 },
  durationMs: 0,
  timings: { totalWallMs: 12, piCallMs: 3 },
  status: "completed",
  progress: {
    done: 0,
    total: 0,
    pending: 0,
    perStream: coverage,
    phase: "done",
  },
};

describe("buildSummary", () => {
  it("exports measured scan timings", () => {
    expect(
      buildSummary({
        target: "/repo",
        generatedAt: "2026-09-23T00:00:00Z",
        exitReason: "completed",
        reveal: false,
        configHash: "cfg",
        detectorVersions: [],
        outcome,
        pi: PI_DISABLED,
      }).timings,
    ).toEqual(outcome.timings);
  });

  it("defaults direct reveal reports to revealed excerpts", () => {
    expect(
      buildSummary({
        target: "/repo",
        generatedAt: "2026-09-23T00:00:00Z",
        exitReason: "completed",
        reveal: true,
        configHash: "cfg",
        detectorVersions: [],
        outcome,
        pi: PI_DISABLED,
      }),
    ).toMatchObject({ reveal: true, excerptMode: "revealed" });
  });

  it("defaults a masked run to masked excerpts", () => {
    expect(
      buildSummary({
        target: "/repo",
        generatedAt: "2026-09-23T00:00:00Z",
        exitReason: "completed",
        reveal: false,
        configHash: "cfg",
        detectorVersions: [],
        outcome,
        pi: PI_DISABLED,
      }),
    ).toMatchObject({ reveal: false, excerptMode: "masked" });
  });

  it("keeps an explicit excerptMode over the reveal-derived default", () => {
    expect(
      buildSummary({
        target: "/repo",
        generatedAt: "2026-09-23T00:00:00Z",
        exitReason: "completed",
        reveal: true,
        excerptMode: "not-stored",
        configHash: "cfg",
        detectorVersions: [],
        outcome,
        pi: PI_DISABLED,
      }),
    ).toMatchObject({ reveal: true, excerptMode: "not-stored" });
  });

  it("sorts detectorVersions and counts verdicts, kinds and severities", () => {
    const files: readonly FileVerdict[] = [
      { path: "a.ts", verdict: "clean", findingIds: [] },
      { path: "b.ts", verdict: "skipped", reason: "binary", findingIds: [] },
      { path: "c.ts", verdict: "clean", findingIds: [] },
    ];
    const findings = [
      normalizeFinding(
        {
          kind: "person-name",
          excerpt: "Иван Петров Сидорович",
          confidence: "high",
          detectorVersion: "t@1",
        },
        { path: "a.ts", detector: "agw", reveal: false },
      ),
      normalizeFinding(
        {
          kind: "credential-secret",
          excerpt: "supersecretkey123",
          confidence: "high",
          detectorVersion: "t@1",
        },
        { path: "c.ts", detector: "oss", reveal: false },
      ),
    ];
    const summary = buildSummary({
      target: "/repo",
      generatedAt: "2026-09-23T00:00:00Z",
      exitReason: "completed",
      reveal: false,
      configHash: "cfg",
      detectorVersions: ["z@2", "a@1"],
      outcome: {
        ...outcome,
        files,
        findings,
      },
      pi: PI_DISABLED,
    });
    expect(summary.detectorVersions).toEqual(["a@1", "z@2"]);
    expect(summary.counts.files).toBe(3);
    expect(summary.counts.findings).toBe(2);
    expect(summary.counts.byVerdict).toMatchObject({ clean: 2, skipped: 1 });
    expect(summary.counts.byKind).toMatchObject({
      "person-name": 1,
      "credential-secret": 1,
    });
    expect(summary.counts.bySeverity.high).toBe(2);
  });

  it("carries the pi coverage block and provenance with path counters and grouped calls", () => {
    // Spec scenario values: 26 eligible, 11 selected (two 2-path groups),
    // 8 distinct pi calls by sha-group, one technical skip.
    const piCoverage: PiCoverageSummary = {
      mode: "triage",
      threshold: 0.3,
      eligible: 26,
      selected: 11,
      checked: 10,
      notSelected: 15,
      errors: 0,
      technicalSkipped: 1,
      calls: 8,
    };
    const piProvenance = {
      providerId: "gateway",
      modelId: "pi-model",
      modelRevision: "unknown",
      routeFingerprint: "route-9f4e",
      detectorVersion: "pi@1",
      contractVersion: "pi-review-v1",
    } as const;
    const summary = buildSummary({
      target: "/repo",
      generatedAt: "2026-09-23T00:00:00Z",
      exitReason: "completed",
      reveal: false,
      configHash: "cfg",
      detectorVersions: [],
      outcome,
      pi: { piCoverage, piProvenance },
    });
    expect(summary.piCoverage).toEqual(piCoverage);
    // Safe provenance lands verbatim — "unknown" stays literal.
    expect(summary.piProvenance).toEqual(piProvenance);
    expect(summary.piProvenance?.modelRevision).toBe("unknown");
  });

  it("carries the gate status and usage under a piGate block", () => {
    const summary = buildSummary({
      target: "/repo",
      generatedAt: "2026-09-23T00:00:00Z",
      exitReason: "completed",
      reveal: false,
      configHash: "cfg",
      detectorVersions: [],
      outcome: {
        ...outcome,
        piGateStatus: {
          enabled: true,
          reason: "enabled",
          model: "kev-4b",
          revision: "jaredpalmer/kev-4b",
          threshold: 0.2,
        },
        piGateUsage: { calls: 12, input: 3000, output: 10 },
      },
      pi: PI_DISABLED,
    });
    expect(summary.piGate).toEqual({
      status: {
        enabled: true,
        reason: "enabled",
        model: "kev-4b",
        revision: "jaredpalmer/kev-4b",
        threshold: 0.2,
      },
      usage: { calls: 12, input: 3000, output: 10 },
    });
  });

  it("states a resolved-but-disabled gate without a usage block", () => {
    const summary = buildSummary({
      target: "/repo",
      generatedAt: "2026-09-23T00:00:00Z",
      exitReason: "completed",
      reveal: false,
      configHash: "cfg",
      detectorVersions: [],
      outcome: {
        ...outcome,
        piGateStatus: { enabled: false, reason: "probe-failed" },
      },
      pi: PI_DISABLED,
    });
    expect(summary.piGate).toEqual({
      status: { enabled: false, reason: "probe-failed" },
    });
  });

  it("omits piGate when the run never resolved a gate", () => {
    const summary = buildSummary({
      target: "/repo",
      generatedAt: "2026-09-23T00:00:00Z",
      exitReason: "completed",
      reveal: false,
      configHash: "cfg",
      detectorVersions: [],
      outcome,
      pi: PI_DISABLED,
    });
    expect(Object.hasOwn(summary, "piGate")).toBe(false);
  });

  it("keeps an explicit null piProvenance for a Pi-disabled run", () => {
    const summary = buildSummary({
      target: "/repo",
      generatedAt: "2026-09-23T00:00:00Z",
      exitReason: "completed",
      reveal: false,
      configHash: "cfg",
      detectorVersions: [],
      outcome,
      pi: PI_DISABLED,
    });
    expect(Object.hasOwn(summary, "piProvenance")).toBe(true);
    expect(summary.piProvenance).toBeNull();
    expect(summary.piCoverage).toEqual(PI_DISABLED.piCoverage);
  });
});
