import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  Finding,
  PiCoverageSummary,
  PiReportData,
  PiReviewProvenance,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import { createNullCacheStore } from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RunHistory } from "./central-history.js";
import type { Io } from "./io.js";
import { createProgressPrinter } from "./progress.js";
import { executeScan, warnEnabledEgress } from "./run-report.js";

const scanControl = vi.hoisted<{ config: unknown; outcome: unknown }>(() => ({
  config: undefined,
  outcome: undefined,
}));
const reportControl = vi.hoisted<{ payload: unknown }>(() => ({
  payload: undefined,
}));

vi.mock("@codescan/core", async () => {
  const actual =
    await vi.importActual<typeof import("@codescan/core")>("@codescan/core");
  return {
    ...actual,
    runScan: (config: unknown) => {
      scanControl.config = config;
      return Promise.resolve(scanControl.outcome);
    },
  };
});

vi.mock("@codescan/report", async () => {
  const actual =
    await vi.importActual<typeof import("@codescan/report")>(
      "@codescan/report",
    );
  return {
    ...actual,
    writeReport: (...args: Parameters<typeof actual.writeReport>) => {
      reportControl.payload = args[1];
      return actual.writeReport(...args);
    },
  };
});

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<script>__REPORT_JSON__</script>"),
}));

const roots: string[] = [];

afterEach(async () => {
  vi.clearAllMocks();
  scanControl.config = undefined;
  scanControl.outcome = undefined;
  reportControl.payload = undefined;
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const configOf = (
  streams: readonly string[] = ["pi", "laya"],
): ResolvedScanConfig => ({
  streams,
  maxFileBytes: 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  cacheEnabled: false,
  cacheDir: join(tmpdir(), "code-scanner-cache"),
  reveal: false,
  noFail: false,
  piBatch: false,
  customDetectors: [],
});

describe("classifier gate egress warnings", () => {
  it("reports the origin without URL credentials, path, query or fragment", () => {
    const warnings: string[] = [];
    warnEnabledEgress(
      {
        ...configOf(),
        piGate: {
          url: "https://synthetic-user:synthetic-pass@gate.example/private-path?key=synthetic-key#synthetic-fragment",
          model: "classifier",
          threshold: 0.5,
          timeoutMs: 1000,
        },
      },
      {
        out: () => undefined,
        err: (line) => warnings.push(line),
        env: {},
        isTty: false,
      },
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("https://gate.example");
    for (const part of [
      "synthetic-user",
      "synthetic-pass",
      "private-path",
      "synthetic-key",
      "synthetic-fragment",
    ]) {
      expect(warnings[0]).not.toContain(part);
    }
  });
});

const piCoverage: PiCoverageSummary = {
  mode: "full",
  eligible: 1,
  selected: 1,
  checked: 1,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 1,
};

const provenance: PiReviewProvenance = {
  providerId: "gateway",
  modelId: "pi-model",
  modelRevision: "unknown",
  routeFingerprint: "unknown",
  detectorVersion: "pi@1",
  contractVersion: "pi-review-v1",
};

const pi: PiReportData = {
  piCoverage,
  piProvenance: provenance,
};

const reviewFinding: Finding = {
  id: "finding-1",
  paths: ["a.ts"],
  kind: "credential-secret",
  detectors: ["oss", "pi"],
  severity: "high",
  span: { startLine: 1, endLine: 1 },
  excerpt: "[masked]",
  confidence: "high",
  detectorVersion: "oss@1",
  piReviews: [
    {
      sourceId: "pi-0",
      findingId: "finding-1",
      sourceDetector: "oss",
      verdict: "confirm",
      reason: "supported",
      span: { startLine: 1, endLine: 1 },
      provenance,
    },
  ],
};

const outcomeOf = (): ScanOutcome => {
  const coverage = {
    pi: { checked: 1, skipped: 0, errors: 0 },
    agw: { checked: 1, skipped: 0, errors: 0 },
  } as ScanOutcome["coverage"];
  return {
    findings: [reviewFinding],
    files: [
      {
        path: "a.ts",
        verdict: "flagged",
        findingIds: [reviewFinding.id],
        piStatus: "checked",
        piReason: "full-mode",
        piSelectionReason: "full-mode",
      },
    ],
    coverage,
    diagnostics: [],
    usage: { piTokens: { input: 8, output: 4 }, piCalls: 1, piAttempts: 1 },
    piCoverage,
    piProvenance: provenance,
    durationMs: 14,
    timings: { totalWallMs: 14, piCallMs: 7 },
    status: "completed",
    progress: {
      done: 1,
      total: 1,
      pending: 0,
      perStream: coverage,
      phase: "done",
    },
  };
};

const run = async (
  config: ResolvedScanConfig,
  outcome: unknown,
): Promise<{
  readonly root: string;
  readonly finishes: { status: string; summary: unknown }[];
  readonly lines: string[];
}> => {
  const root = await mkdtemp(join(tmpdir(), "code-scanner-run-report-"));
  roots.push(root);
  const outDir = join(root, "report");
  await mkdir(outDir);
  scanControl.outcome = outcome;
  const finishes: { status: string; summary: unknown }[] = [];
  const history: RunHistory = {
    onProgress: () => undefined,
    onGroupCompleted: () => undefined,
    onReadPhaseVerdicts: () => undefined,
    recordManifest: () => undefined,
    recordManifestHashes: () => undefined,
    finish: (status, summary) => finishes.push({ status, summary }),
    close: () => undefined,
  };
  const lines: string[] = [];
  const io: Io = {
    out: (line) => lines.push(line),
    err: () => undefined,
    env: {},
    isTty: false,
  };
  await executeScan({
    targetDir: join(root, "target"),
    config,
    built: { detectors: [], close: () => Promise.resolve() },
    cache: createNullCacheStore(),
    configHash: "config-hash",
    detectorVersions: ["pi@1", "laya@1"],
    outDir,
    history,
    printer: createProgressPrinter(io.out, false),
    controller: new AbortController(),
    io,
  });
  return { root, finishes, lines };
};

const jsonAt = async <T>(root: string, name: string): Promise<T> =>
  JSON.parse(await readFile(join(root, "report", name), "utf8")) as T;

describe("executeScan report bridge", () => {
  it("prints the closing line with singular nouns for one finding in one file", async () => {
    const { lines } = await run(configOf(), outcomeOf());
    expect(lines.at(-1)).toMatch(/^scan completed: 1 finding in 1 file \(/);
  });

  it.each([
    { findingCount: 0, fileCount: 0, expected: "0 findings in 0 files" },
    { findingCount: 0, fileCount: 1, expected: "0 findings in 1 file" },
    { findingCount: 2, fileCount: 2, expected: "2 findings in 2 files" },
    { findingCount: 1, fileCount: 2, expected: "1 finding in 2 files" },
    { findingCount: 2, fileCount: 1, expected: "2 findings in 1 file" },
  ])(
    "uses independent noun forms with findings=$findingCount and files=$fileCount",
    async ({ findingCount, fileCount, expected }) => {
      const findings: Finding[] = Array.from(
        { length: findingCount },
        (_, index) => ({
          ...reviewFinding,
          id: `finding-${index + 1}`,
          detectors: ["oss"],
          piReviews: [],
        }),
      );
      const coverage = {
        agw: { checked: 0, skipped: 0, errors: 0 },
        pi: { checked: 0, skipped: 0, errors: 0 },
        oss: { checked: fileCount, skipped: 0, errors: 0 },
        laya: { checked: 0, skipped: 0, errors: 0 },
      };
      const outcome: ScanOutcome = {
        findings,
        files: Array.from({ length: fileCount }, (_, index) => ({
          path: index === 0 ? "a.ts" : "b.ts",
          verdict: index === 0 && findingCount > 0 ? "flagged" : "clean",
          findingIds: index === 0 ? findings.map(({ id }) => id) : [],
          piStatus: "technical-skip",
          piReason: "pi-disabled",
        })),
        coverage,
        diagnostics: [],
        usage: { piTokens: { input: 0, output: 0 }, piCalls: 0, piAttempts: 0 },
        durationMs: 14,
        timings: { totalWallMs: 14, piCallMs: 0 },
        status: "completed",
        progress: {
          done: fileCount,
          total: fileCount,
          pending: 0,
          perStream: coverage,
          phase: "done",
        },
      };
      const { root, lines } = await run(configOf(["oss"]), outcome);

      expect(lines.join("")).toBe(
        `scan completed: ${expected} (14ms) → ${join(root, "report")}\n`,
      );
    },
  );

  it("uses one Pi payload for both report artifacts and history", async () => {
    const { root, finishes } = await run(configOf(), outcomeOf());
    const findings = await jsonAt<{
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
      findings: readonly Finding[];
      files: readonly { piStatus?: string; piReason?: string }[];
    }>(root, "findings.json");
    const summary = await jsonAt<{
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
    }>(root, "summary.json");
    const payload = reportControl.payload as {
      pi: PiReportData;
      summary: {
        piCoverage: PiCoverageSummary;
        piProvenance: PiReviewProvenance | null;
      };
    };
    const historySummary = finishes[0]?.summary as
      { pi?: PiReportData; timings?: ScanOutcome["timings"] } | undefined;

    expect(findings).toMatchObject({
      piCoverage,
      piProvenance: provenance,
      findings: [{ piReviews: reviewFinding.piReviews }],
      files: [{ piStatus: "checked", piReason: "full-mode" }],
    });
    expect(summary).toEqual({ ...payload.summary });
    expect(payload.pi).toEqual(pi);
    expect(payload.summary.piCoverage).toBe(payload.pi.piCoverage);
    expect(payload.summary.piProvenance).toBe(payload.pi.piProvenance);
    expect(historySummary).toMatchObject({
      pi,
      timings: outcomeOf().timings,
    });
    expect(historySummary?.pi).toBe(payload.pi);
    expect(finishes[0]?.status).toBe("completed");
  });

  it("persists the gate status and usage into history like summary.json", async () => {
    const gated: ScanOutcome = {
      ...outcomeOf(),
      piGateStatus: {
        enabled: true,
        reason: "enabled",
        model: "kev-4b",
        revision: "6cfce5c2",
        threshold: 0.2,
      },
      piGateUsage: { calls: 1, input: 42, output: 3 },
    };
    const { root, finishes } = await run(configOf(), gated);
    const summary = await jsonAt<{ piGate?: unknown }>(root, "summary.json");
    const historySummary = finishes[0]?.summary as { piGate?: unknown };

    // spec pi-classifier-gate "Статус и расход гейта в отчётности": the
    // central history and findings.db carry the same block summary.json
    // does — a CLI run must not drop it on the way to finish().
    expect(summary.piGate).toEqual({
      status: gated.piGateStatus,
      usage: gated.piGateUsage,
    });
    expect(historySummary.piGate).toEqual(summary.piGate);
  });

  it("fails closed when an enabled Pi scan lacks report metadata", async () => {
    const config = configOf();
    const malformed = {
      ...outcomeOf(),
      piCoverage: undefined,
      piProvenance: undefined,
    };
    await expect(run(config, malformed)).rejects.toThrow(
      "scan: required Pi report metadata unavailable",
    );
  });

  it("fails closed when the Pi report is not in full mode", async () => {
    const malformed = {
      ...outcomeOf(),
      piCoverage: { ...piCoverage, mode: "triage", threshold: 0.3 },
    };
    await expect(run(configOf(), malformed)).rejects.toThrow(
      "scan: Pi report metadata is inconsistent",
    );
  });

  it("fails closed when Pi counters do not match per-file states", async () => {
    const malformed = {
      ...outcomeOf(),
      piCoverage: { ...piCoverage, technicalSkipped: 1 },
    };
    await expect(run(configOf(), malformed)).rejects.toThrow(
      "scan: Pi report metadata is inconsistent",
    );
  });

  it("keeps read-phase exclusions out of the Pi counter check", async () => {
    // spec catalog-report: a binary pseudo-group and a symlink carry
    // technical-skip/file-excluded and join no Pi counter.
    const excluded = {
      piStatus: "technical-skip",
      piReason: "file-excluded",
    } as const;
    const base = outcomeOf();
    const outcome: ScanOutcome = {
      ...base,
      files: [
        ...base.files,
        {
          path: "blob.bin",
          verdict: "skipped",
          reason: "binary",
          findingIds: [],
          ...excluded,
        },
        {
          path: "link.ts",
          verdict: "skipped",
          reason: "symlink",
          findingIds: [],
          ...excluded,
        },
      ],
    };
    const { root, finishes } = await run(configOf(), outcome);
    const findings = await jsonAt<{ piCoverage: PiCoverageSummary }>(
      root,
      "findings.json",
    );

    expect(findings.piCoverage).toEqual(piCoverage);
    expect(finishes[0]?.status).toBe("completed");
  });

  it("emits an explicit zero Pi state for disabled runs ", async () => {
    const disabledOutcome = {
      ...outcomeOf(),
      findings: [],
      files: [
        {
          path: "a.ts",
          verdict: "clean",
          findingIds: [],
          piStatus: "technical-skip",
          piReason: "pi-disabled",
        },
      ],
      piCoverage: undefined,
      piProvenance: null,
    };
    const { root } = await run(configOf(["laya"]), disabledOutcome);
    const findings = await jsonAt<{
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
    }>(root, "findings.json");

    expect(findings).toEqual({
      schemaVersion: 2,
      findings: [],
      files: disabledOutcome.files,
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
    });
  });
});

describe("completed scan progress", () => {
  it.each([
    { isTty: false, done: 0, total: 0, expected: "[done] 0/0 groups\n" },
    { isTty: false, done: 1, total: 1, expected: "[done] 1/1 group\n" },
    { isTty: false, done: 2, total: 2, expected: "[done] 2/2 groups\n" },
    { isTty: false, done: 0, total: 1, expected: "[done] 0/1 group\n" },
    {
      isTty: true,
      done: 0,
      total: 0,
      expected: "\r\u001B[K[done] 0/0 groups\n",
    },
    {
      isTty: true,
      done: 1,
      total: 1,
      expected: "\r\u001B[K[done] 1/1 group\n",
    },
    {
      isTty: true,
      done: 2,
      total: 2,
      expected: "\r\u001B[K[done] 2/2 groups\n",
    },
  ])(
    "uses the total group count for $done/$total with TTY=$isTty",
    ({ isTty, done, total, expected }) => {
      const output: string[] = [];
      const printer = createProgressPrinter(
        (chunk) => output.push(chunk),
        isTty,
      );

      printer.onProgress({
        ...outcomeOf().progress,
        done,
        total,
        pending: total - done,
      });

      expect(output.join("")).toBe(expected);
    },
  );
});
