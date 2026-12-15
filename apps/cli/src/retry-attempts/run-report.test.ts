import { rm } from "node:fs/promises";

import type { Finding } from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setField } from "../test-utils/async-fixture/mutable-fixture.js";
import {
  caseSetup0003,
  caseSetup0004,
  caseSetup0006,
  configOf,
  PROGRESS_CASES,
  reportControl,
  reviewFinding,
  roots,
  scanControl,
  splitArray0001,
} from "./run-report-test/helper-1.fixture.js";
import {
  caseStep0007,
  outcomeOf,
  run,
  splitStep0003,
  splitStep0024,
  splitStep0027,
} from "./run-report-test/helper-2.fixture.js";

vi.mock("@codescan/core", async () => {
  const actual = await vi.importActual<typeof import("@codescan/core")>("@codescan/core");
  return {
    ...actual,
    runScan: (config: unknown) => {
      setField(scanControl, "config", config);
      return Promise.resolve(scanControl.outcome);
    },
  };
});

vi.mock("@codescan/report", async () => {
  const actual = await vi.importActual<typeof import("@codescan/report")>("@codescan/report");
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

  it.each([...splitArray0001()])(
    "uses independent noun forms with findings=$findingCount and files=$fileCount",
    async ({ findingCount, fileCount, expected }) => {
      const findings: Finding[] = Array.from({ length: findingCount }, (_, index) => ({
        ...reviewFinding,
        id: `finding-${String(index + 1)}`,
        detectors: ["oss"],
        piReviews: [],
      }));
      await splitStep0024({ fileCount, findings, findingCount, expected });
    },
  );

  it("uses one Pi payload for both report artifacts and history", async () => {
    const { root, finishes } = await run(configOf(), outcomeOf());
    const findings = await caseSetup0003(root);
    const summary = await caseSetup0004(root);
    const payload = reportControl.payload as Parameters<typeof caseStep0007>[0]["payload"];
    const historySummary = caseSetup0006(finishes);
    caseStep0007({ findings, summary, payload, historySummary, finishes });
  });

  splitStep0027();
});

describe("completed scan progress", () => {
  it.each(PROGRESS_CASES)(
    "uses the total group count for $done/$total with TTY=$isTty",
    ({ isTty, done, total, expected }) => {
      splitStep0003({ isTty, done, total, expected });
    },
  );
});
