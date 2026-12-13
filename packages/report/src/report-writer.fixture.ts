import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding, PiReportData } from "@codescan/core";
import { normalizeFinding } from "@codescan/core";
import { afterEach, vi } from "vitest";

import type { buildSummary } from "./summary.js";

const actualFs =
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
export const realWriteFile = actualFs.writeFile;
export const realRename = actualFs.rename;

/** Complete pi block of a Pi-disabled run: real zero counters (nothing
 * is eligible when the stream is off) and the mandated `null`
 * provenance — never synthesized by the writer, always caller-supplied. */
export const PI_DISABLED: PiReportData = {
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

export const makeFinding = (
  path: string,
  kind: Finding["kind"],
  line: number,
  excerpt: string,
  reveal = false,
): Finding =>
  normalizeFinding(
    {
      kind,
      span: { startLine: line, endLine: line },
      excerpt,
      confidence: "high",
      detectorVersion: "t@1",
    },
    { path, detector: "oss", reveal },
  );

export const makeSummary = (
  pi: PiReportData = PI_DISABLED,
): ReturnType<typeof buildSummary> => ({
  target: "/repo",
  generatedAt: "2026-09-22T00:00:00Z",
  exitReason: "completed",
  reveal: false,
  excerptMode: "masked",
  configHash: "cfg",
  detectorVersions: [],
  durationMs: 0,
  timings: { totalWallMs: 0, piCallMs: 0 },
  counts: {
    files: 0,
    findings: 0,
    byVerdict: { flagged: 0, clean: 0, error: 0, skipped: 0 },
    byKind: {
      "person-name": 0,
      "internal-domain": 0,
      "credential-secret": 0,
      "confidentiality-marker": 0,
      "agw-entity": 0,
      "classifier-sensitive": 0,
      "personal-data": 0,
      "corporate-sensitive": 0,
    },
    bySeverity: { low: 0, medium: 0, high: 0 },
  },
  coverage: {
    agw: { checked: 0, skipped: 0, errors: 0 },
    pi: { checked: 0, skipped: 0, errors: 0 },
    oss: { checked: 0, skipped: 0, errors: 0 },
    laya: { checked: 0, skipped: 0, errors: 0 },
  },
  usage: { piTokens: { input: 0, output: 0 }, piCalls: 0, piAttempts: 0 },
  diagnostics: [],
  piCoverage: pi.piCoverage,
  piProvenance: pi.piProvenance,
});

const dirs: string[] = [];
export const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-report-test-"));
  dirs.push(dir);
  return dir;
};
export const registerCleanup = (): void => {
  afterEach(async () => {
    vi.mocked(writeFile).mockImplementation(realWriteFile);
    vi.mocked(rename).mockImplementation(realRename);
    await Promise.all(
      dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
    );
  });
};
