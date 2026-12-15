import type { ServerResponse } from "node:http";

import type { PiReviewProvenance } from "@codescan/core";
import { fuseFindings } from "@codescan/core";
import { expect, it } from "vitest";

import { judgmentInputHash } from "../../../exit-code/judge-overlay.js";
import { createStateCell, setCell } from "../../../scan-command/state-cell.js";
import {
  detailOf,
  openScanWith,
  openStore,
  requestSnapshot,
} from "../../../test-utils/ui-api/ui-read.fixture.js";
import type { UiRouteContext } from "../../resume/routes.js";
import {
  caseSetup0005,
  caseStep0006,
  group,
  seedHistoricalJudgment,
  splitObject0001,
  splitStep0001,
  splitStep0005,
  splitStep0010,
  splitStep0027,
  splitStep0029,
  splitStep0030,
  splitStep0031,
  splitStep0033,
} from "./helper-1.fixture.js";

export function splitStep0006(
  store: import("@codescan/history").HistoryStore,
  sha256: string,
  dbPath: string,
): void {
  store.recordGroup("scan-1", group(sha256));
  const base = fuseFindings(group(sha256).scan.findings)[0];
  if (base === undefined) throw new Error("expected fused finding");
  seedHistoricalJudgment(
    dbPath,
    "scan-1",
    base.id,
    judgmentInputHash(base, new Map([["src/a.ts", sha256]])),
  );
  splitStep0001(store);
}

export function splitStep0009(
  context: UiRouteContext,
  fileLoads: import("../../../scan-command/state-cell.js").StateCell<number>,
): void {
  const responseBody = createStateCell<string | undefined>(undefined);
  const response = {
    setHeader: () => undefined,
    writeHead: () => undefined,
    end: (body?: string) => {
      setCell(responseBody, body);
    },
  } as unknown as ServerResponse;
  splitStep0005({ context, response, responseBody, fileLoads });
}

function splitStep0011(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0010(disabledStore);
}

function splitStep0012(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0011(disabledStore);
}

function splitStep0013(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0012(disabledStore);
}

function splitStep0014(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0013(disabledStore);
}

function splitStep0015(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0014(disabledStore);
}

function splitStep0016(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0015(disabledStore);
}

function splitStep0017(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0016(disabledStore);
}

function splitStep0018(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0017(disabledStore);
}

function splitStep0019(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0018(disabledStore);
}

function splitStep0020(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0019(disabledStore);
}

function splitStep0021(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0020(disabledStore);
}

function splitStep0022(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0021(disabledStore);
}

function splitStep0023(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0022(disabledStore);
}

function splitStep0024(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0023(disabledStore);
}

function splitStep0025(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0024(disabledStore);
}

function splitStep0026(
  detail: import("../../cache-warning/dto.js").ApiScanDetail,
  coverage: import("@codescan/core").PiCoverageCounts & {
    readonly mode: "triage";
    readonly threshold: number;
  },
): void {
  expect(detail).toMatchObject({ piCoverage: coverage });
  expect(detail).not.toHaveProperty("piProvenance");
  expect(JSON.stringify(detail)).not.toContain("sentinel-secret");
  const disabledStore = openStore();
  openScanWith(disabledStore);
  disabledStore.finishScan(
    "scan-1",
    "completed",
    {
      pi: {
        ...splitObject0001(coverage),
      },
    },
    2000,
  );
  splitStep0025(disabledStore);
}

function splitStep0028(
  coverage: import("@codescan/core").PiCoverageCounts & {
    readonly mode: "triage";
    readonly threshold: number;
  },
  provenance: PiReviewProvenance,
): void {
  const store = openStore();
  openScanWith(store);
  store.finishScan(
    "scan-1",
    "completed",
    {
      pi: {
        piCoverage: coverage,
        layaAssessments: [],
        piProvenance: { ...provenance, apiKey: "sentinel-secret" },
      },
    },
    2000,
  );
  const detail = detailOf(store, "scan-1");
  splitStep0026(detail, coverage);
}

function splitStep0032(
  streamKey: "oss:gitleaks" | "oss",
  status: "running" | "failed" | "stopped-manual" | "completed",
  tools: { readonly fio: "checked"; readonly gitleaks?: "checked" },
): void {
  const store = openStore();
  openScanWith(store, {
    request: requestSnapshot({ streams: ["oss"], ossTools: ["fio"] }),
  });
  store.recordGroup("scan-1", group("b".repeat(64)));
  store.finishScan("scan-1", "completed", undefined, 2000);
  const runId = store.openStreamRun("scan-1", streamKey, "oss@1", "cfg", {
    startedAt: 3000,
  });
  if (status !== "running") {
    store.finishScanRun(runId, { status, finishedAt: 4000 });
  }
  splitStep0031(store, tools);
}

function splitStep0034(): void {
  it("serves persisted Pi evidence on the files route", () => {
    const store = openStore();
    openScanWith(store);
    const sha256 = "b".repeat(64);
    const completed = group(sha256);
    store.recordGroup("scan-1", {
      ...completed,
      scan: {
        ...completed.scan,
        piStatus: "checked",
        piReason: "laya-threshold",
        piSelectionReason: "laya-threshold",
      },
    });

    splitStep0033(store);
  });
}

function splitStep0035(): void {
  it("preserves the path-level Pi status, reason, and selection reason", () => {
    splitStep0029();
  });
  it("maps an oss error to both tools — a failed engine voids its sibling", () => {
    const checked = caseSetup0005();
    caseStep0006(checked);
  });
  it.each([
    ["running", "oss:gitleaks", { fio: "checked" }],
    ["failed", "oss:gitleaks", { fio: "checked" }],
    ["stopped-manual", "oss:gitleaks", { fio: "checked" }],
    ["completed", "oss", { fio: "checked", gitleaks: "checked" }],
  ] as const)("files catalogue respects %s run %s", (status, streamKey, tools) => {
    splitStep0032(streamKey, status, tools);
  });
  splitStep0034();
}

export function splitStep0036(
  coverage: import("@codescan/core").PiCoverageCounts & {
    readonly mode: "triage";
    readonly threshold: number;
  },
): void {
  const provenance: PiReviewProvenance = {
    providerId: "relay",
    modelId: "review-model",
    modelRevision: "unknown",
    routeFingerprint: "route-fingerprint",
    detectorVersion: "pi@1.0.0",
    contractVersion: "pi-review-v1",
  };
  it("projects safe aggregate coverage and provenance from history", () => {
    const store = openStore();
    openScanWith(store);
    splitStep0027(store, coverage, provenance);
  });
  it("preserves explicit null provenance and drops malformed provenance", () => {
    splitStep0028(coverage, provenance);
  });
  it("omits coverage with inconsistent selected outcome counts", () => {
    splitStep0030(coverage, provenance);
  });
  splitStep0035();
}
