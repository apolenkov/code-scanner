import { rm } from "node:fs/promises";
import { join } from "node:path";

import type * as codescanCore from "@codescan/core";
import type * as codescanReport from "@codescan/report";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setField } from "../test-utils/scan/mutable-fixture.js";
import { run } from "./run-report-test/run-report-runner.fixture.js";
import {
  configOf,
  disabledOutcome,
  historySummaryOf,
  jsonAt,
  malformedPiCounters,
  malformedTriageReport,
  malformedWithoutPiMetadata,
  NOUN_CASES,
  outcomeForNounCase,
  outcomeOf,
  outcomeWithExcludedFiles,
  pi,
  piCoverage,
  type PiReportPayload,
  type PiSummary,
  PROGRESS_CASES,
  provenance,
  readFindingsReport,
  renderProgress,
  reportControl,
  reviewFinding,
  roots,
  scanControl,
} from "./run-report-test/run-report-setup.fixture.js";

vi.mock("@codescan/core", async () => {
  const actual = await vi.importActual<typeof codescanCore>("@codescan/core");
  return {
    ...actual,
    runScan: (config: unknown) => {
      setField(scanControl, "config", config);
      return Promise.resolve(scanControl.outcome);
    },
  };
});

vi.mock("@codescan/report", async () => {
  const actual = await vi.importActual<typeof codescanReport>("@codescan/report");
  return {
    ...actual,
    writeReport: (...args: Parameters<typeof actual.writeReport>) => {
      setField(reportControl, "payload", args[1]);
      return actual.writeReport(...args);
    },
  };
});

vi.mock("../viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<script>__REPORT_JSON__</script>"),
}));

afterEach(async () => {
  vi.clearAllMocks();
  setField(scanControl, "config", undefined);
  setField(scanControl, "outcome", undefined);
  setField(reportControl, "payload", undefined);
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("executeScan report bridge", () => {
  it("prints the closing line with singular nouns for one finding in one file", async () => {
    const { lines } = await run(configOf(), outcomeOf());
    expect(lines.at(-1)).toMatch(/^scan completed: 1 finding in 1 file \(/);
  });

  it.each([...NOUN_CASES])(
    "uses independent noun forms with findings=$findingCount and files=$fileCount",
    async ({ findingCount, fileCount, expected }) => {
      const outcome = outcomeForNounCase(findingCount, fileCount);
      const { root, lines } = await run(configOf(["oss"]), outcome);
      const status = fileCount === 0 ? "⊘ Skipped — 0 files skipped" : "completed";
      expect(lines.join("")).toBe(`scan ${status}: ${expected} (14ms) → ${join(root, "report")}\n`);
    },
  );
});

describe("executeScan Pi report artifacts", () => {
  it("writes one Pi payload into both report artifacts and the payload", async () => {
    const { root } = await run(configOf(), outcomeOf());
    const findings = await readFindingsReport(root);
    const summary = await jsonAt<PiSummary>(root, "summary.json");
    const payload = reportControl.payload as PiReportPayload;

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
  });
});

describe("executeScan Pi history sync", () => {
  it("passes the same Pi payload to history and completes the run", async () => {
    const { finishes } = await run(configOf(), outcomeOf());
    const payload = reportControl.payload as PiReportPayload;
    const historySummary = historySummaryOf(finishes);

    expect(historySummary).toMatchObject({
      pi,
      timings: outcomeOf().timings,
    });
    expect(historySummary?.pi).toBe(payload.pi);
    expect(finishes[0]?.status).toBe("completed");
  });
});

describe("executeScan Pi report validation", () => {
  it("fails closed when an enabled Pi scan lacks report metadata", async () => {
    await expect(run(configOf(), malformedWithoutPiMetadata())).rejects.toThrow(
      "scan: required Pi report metadata unavailable",
    );
  });

  it("fails closed when the Pi report is not in full mode", async () => {
    await expect(run(configOf(), malformedTriageReport())).rejects.toThrow(
      "scan: Pi report metadata is inconsistent",
    );
  });

  it("fails closed when Pi counters do not match per-file states", async () => {
    await expect(run(configOf(), malformedPiCounters())).rejects.toThrow(
      "scan: Pi report metadata is inconsistent",
    );
  });
});

describe("executeScan Pi exclusion and disabled states", () => {
  it("keeps read-phase exclusions out of the Pi counter check", async () => {
    const outcome = outcomeWithExcludedFiles(outcomeOf());
    const { root, finishes } = await run(configOf(), outcome);
    const findings = await readFindingsReport(root);

    expect(findings.piCoverage).toEqual(piCoverage);
    expect(finishes[0]?.status).toBe("completed");
  });
});

describe("executeScan disabled Pi state", () => {
  it("emits an explicit zero Pi state for disabled runs ", async () => {
    const disabled = disabledOutcome();
    const { root } = await run(configOf(["laya"]), disabled);
    const findings = await readFindingsReport(root);

    expect(findings).toEqual({
      schemaVersion: 2,
      findings: [],
      files: disabled.files,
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
  it.each(PROGRESS_CASES)(
    "uses the total group count for $done/$total with TTY=$isTty",
    ({ isTty, done, total, expected }) => {
      expect(renderProgress(isTty, done, total)).toBe(expected);
    },
  );
});
