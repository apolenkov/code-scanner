import type { Finding } from "@codescan/core";
import type { HistoryStore, ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import { completedGroup, scanInput } from "../../../test-utils/ui-api/ui-fixtures.js";
import {
  errorCode,
  postJson,
  raw,
  serve,
  stores,
} from "../../../test-utils/ui-api/ui-server.fixture.js";
import { UiApiError } from "../../add-stream/api.js";
import type { DriftInfo } from "../../cache-warning/dto.js";
import { uiReadStoreFrom } from "../../read/read.js";

export const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "0123456789abcdef",
  paths: ["src/hr/payroll.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 12, endLine: 12 },
  excerpt: "Ив**ов",
  confidence: "high",
  detectorVersion: "agw@1.0.0",
  ...over,
});

export async function splitStep0001(dbPath: string): Promise<void> {
  const reader = openHistory(dbPath);
  stores.push(reader);
  const { port } = await serve({ store: uiReadStoreFrom(reader) });
  const list = JSON.parse((await raw(port, { path: "/api/scans" })).body) as {
    scans: { id: string; interrupted?: boolean }[];
  };
  expect(list.scans.find((s) => s.id === "scan-dead")?.interrupted).toBe(true);
  expect(list.scans.find((s) => s.id === "scan-done")).not.toHaveProperty("interrupted");
  const detail = JSON.parse((await raw(port, { path: "/api/scans/scan-dead" })).body) as {
    interrupted?: boolean;
  };
  expect(detail.interrupted).toBe(true);
}

function splitStep0002(
  history: HistoryStore,
  finishedAt: number,
  runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>,
): void {
  const streamRunId = history.openStreamRun(
    "contract-scan",
    "oss:fio",
    "SENSITIVE_DETECTOR_FP",
    "SENSITIVE_INPUT_FP",
    { startedAt: finishedAt + 1000, detail: { secret: "SENSITIVE_RUN" } },
  );
  runIds.push(streamRunId);
  history.finishScanRun(streamRunId, {
    status: "completed",
    finishedAt: finishedAt + 2000,
    markStream: "oss",
    detail: { secret: "SENSITIVE_RUN" },
  });
}

export function splitStep0003(
  history: HistoryStore,
  finishedAt: number,
  runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>,
): void {
  history.finishScan(
    "contract-scan",
    "stopped-deadline",
    {
      usage: { piTokens: { input: 3, output: 4 }, piCalls: 2 },
      diagnostics: [{ path: "/SENSITIVE/path", message: "SENSITIVE_SUMMARY" }],
      privateSummaryField: "SENSITIVE_EXTRA",
    },
    finishedAt,
  );
  splitStep0002(history, finishedAt, runIds);
}

export async function splitStep0006(port: number): Promise<void> {
  const fileResponse = await raw(port, {
    path: "/api/scans/contract-scan/files",
  });
  const filePage = JSON.parse(fileResponse.body) as {
    readonly total: number;
    readonly items: readonly Record<string, unknown>[];
  };
  expect(filePage.total).toBe(4);
  expect(filePage.items.map((file) => file.verdict).toSorted()).toEqual([
    "clean",
    "error",
    "flagged",
    "skipped",
  ]);
  expect(filePage.items.every((file) => typeof file.sha256 === "string")).toBe(true);
  expect(filePage.items.every((file) => !("findingIds" in file))).toBe(true);
}

export interface SplitStep0008Context {
  readonly runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>;
  readonly history: HistoryStore;
  readonly requestSnapshot: ScanRequestSnapshot;
  readonly startedAt: number;
  readonly finishedAt: number;
}

export interface SplitStep0009Context {
  readonly detail: {
    readonly status: string;
    readonly stopReason?: string;
    readonly startedAt: number;
    readonly finishedAt?: number;
    readonly head?: string;
    readonly counts: { findings: number; flagged: number; files: number };
    readonly coverage: Record<string, unknown>;
    readonly usage: unknown;
    readonly request: unknown;
    readonly addedStreams: readonly { detectorId: string; at: number }[];
    readonly runs: readonly { runId: number; kind: string; status: string }[];
    readonly activeJob: unknown;
    readonly staleFindings: number;
  };
  readonly runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>;
  readonly finishedAt: number;
  readonly response: import("../../../test-utils/ui-api/ui-server.fixture.js").RawResponse;
  readonly port: number;
}

export interface SplitStep0010Context {
  readonly detail: {
    readonly status: string;
    readonly stopReason?: string;
    readonly startedAt: number;
    readonly finishedAt?: number;
    readonly head?: string;
    readonly counts: { findings: number; flagged: number; files: number };
    readonly coverage: Record<string, unknown>;
    readonly usage: unknown;
    readonly request: unknown;
    readonly addedStreams: readonly { detectorId: string; at: number }[];
    readonly runs: readonly { runId: number; kind: string; status: string }[];
    readonly activeJob: unknown;
    readonly staleFindings: number;
  };
  readonly runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>;
  readonly finishedAt: number;
  readonly response: import("../../../test-utils/ui-api/ui-server.fixture.js").RawResponse;
  readonly port: number;
}

export interface SplitStep0011Context {
  readonly detail: {
    readonly status: string;
    readonly stopReason?: string;
    readonly startedAt: number;
    readonly finishedAt?: number;
    readonly head?: string;
    readonly counts: { findings: number; flagged: number; files: number };
    readonly coverage: Record<string, unknown>;
    readonly usage: unknown;
    readonly request: unknown;
    readonly addedStreams: readonly { detectorId: string; at: number }[];
    readonly runs: readonly { runId: number; kind: string; status: string }[];
    readonly activeJob: unknown;
    readonly staleFindings: number;
  };
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>;
  readonly response: import("../../../test-utils/ui-api/ui-server.fixture.js").RawResponse;
  readonly port: number;
}

export interface SplitStep0012Context {
  readonly response: import("../../../test-utils/ui-api/ui-server.fixture.js").RawResponse;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>;
  readonly port: number;
}

export async function splitStep0013(port: number): Promise<void> {
  const res = await raw(port, { path: "/api/scans?limit=1" });
  const doc = JSON.parse(res.body) as {
    scans: { id: string; repoName: string }[];
    total: number;
  };
  expect(doc.total).toBe(2);
  expect(doc.scans).toHaveLength(1);
  expect(doc.scans[0]?.id).toBe("scan-2");
  expect(res.body).not.toContain('"items"');
  expect(res.body).not.toContain('"nextOffset"');
  const second = JSON.parse((await raw(port, { path: "/api/scans?limit=1&offset=1" })).body) as {
    scans: { id: string }[];
    total: number;
  };
  expect(second.scans.map(({ id }) => id)).toEqual(["scan-1"]);
  expect(second.total).toBe(2);
}

export async function splitStep0014(
  detail: {
    id: string;
    repoName: string;
    coverage: Record<string, { checked: number }>;
    counts: { findings: number; flagged: number; files: number };
    activeJob: unknown;
    runs: unknown[];
  },
  port: number,
): Promise<void> {
  expect(detail.id).toBe("scan-1");
  expect(detail.repoName).toBe("erp-monolith");
  expect(detail.coverage.agw?.checked).toBe(2);
  expect(detail.counts).toMatchObject({ findings: 1, flagged: 1, files: 2 });
  expect(detail.activeJob).toBeNull();
  expect(detail.runs).toEqual([
    {
      runId: 1,
      kind: "scan",
      status: "running",
      startedAt: 1000,
    },
  ]);
  const missing = await raw(port, { path: "/api/scans/nope" });
  expect(missing.status).toBe(404);
  expect(errorCode(missing)).toBe("not-found");
}

export function splitStep0015(store: HistoryStore): void {
  store.openScan(scanInput({ id: "scan-1", headSha: "a91c3f" }));
  store.openScan(
    scanInput({
      id: "scan-2",
      targetDir: "/repos/billing",
      startedAt: 2000,
    }),
  );
  store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
  store.recordGroup("scan-1", completedGroup({ paths: ["src/clean.ts"], sha256: "b".repeat(64) }));
  store.updateProgress("scan-1", 1, 3);
}

export async function splitStep0016(seeded: () => HistoryStore): Promise<void> {
  const bare = await serve({ store: uiReadStoreFrom(seeded()) });
  const res = await raw(bare.port, { path: "/api/health" });
  expect(res.status).toBe(200);
  expect(JSON.parse(res.body)).toEqual({ ok: true, context: false });
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.headers["x-content-type-options"]).toBe("nosniff");
  const authed = await serve({
    store: uiReadStoreFrom(seeded()),
    token: "tok-1",
  });
  const authedRes = await raw(authed.port, {
    path: "/api/health?token=tok-1",
  });
  expect(JSON.parse(authedRes.body)).toEqual({ ok: true, context: true });
}

export async function splitStep0017(
  byKind: { items: Finding[]; total: number },
  port: number,
): Promise<void> {
  expect(byKind.total).toBe(0);
  const files = JSON.parse(
    (await raw(port, { path: "/api/scans/scan-1/files?verdict=clean" })).body,
  ) as {
    items: {
      path: string;
      verdict: string;
      streams: Record<string, string>;
    }[];
    total: number;
  };
  expect(files.total).toBe(1);
  expect(files.items[0]?.path).toBe("src/clean.ts");
  expect(files.items[0]?.streams).toEqual({ agw: "checked" });
}

export async function splitStep0019(seeded: () => HistoryStore, drift: DriftInfo): Promise<void> {
  const withProbe = await serve({
    store: uiReadStoreFrom(seeded()),
    driftProbe: () => Promise.resolve(drift),
  });
  const res = await raw(withProbe.port, { path: "/api/scans/scan-1/drift" });
  expect(res.status).toBe(200);
  expect(JSON.parse(res.body)).toEqual(drift);
  const notRepo = await serve({
    store: uiReadStoreFrom(seeded()),
    driftProbe: () => Promise.reject(new UiApiError("not-a-repo", "not a git repository")),
  });
  const denied = await raw(notRepo.port, { path: "/api/scans/scan-1/drift" });
  expect(denied.status).toBe(422);
  expect(errorCode(denied)).toBe("not-a-repo");
}

export type SplitObject0001Type = Pick<
  NonNullable<Partial<import("@codescan/history").OpenScanInput> | undefined>,
  "id" | "request"
>;

export type SplitObject0002Type = Pick<
  ScanRequestSnapshot,
  | "v"
  | "streams"
  | "ossTools"
  | "judge"
  | "deadlineAt"
  | "maxFileBytes"
  | "inputHashes"
  | "detectors"
>;

export type SplitObject0003Type = Pick<
  DriftInfo,
  "headThen" | "headNow" | "filesAdded" | "filesRemoved" | "filesModified"
>;

export async function splitStep0022(seeded: () => HistoryStore): Promise<void> {
  const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
  expect((await raw(port, { path: "/api/scans?limit=abc" })).status).toBe(422);
  expect((await raw(port, { path: "/api/scans?limit=0" })).status).toBe(422);
  expect((await raw(port, { path: "/api/scans?offset=-1" })).status).toBe(422);
  expect((await raw(port, { path: "/api/scans?limit=1&offset=0" })).status).toBe(200);
  const res = await raw(port, { path: "/api/scans?status=bogus" });
  expect(res.status).toBe(422);
  expect(errorCode(res)).toBe("invalid-request");
  const { error } = JSON.parse(res.body) as {
    error: { message: string };
  };
  expect(error.message).toContain('"status"');
  expect(error.message).toContain("completed");
}

export async function splitStep0023(seeded: () => HistoryStore): Promise<void> {
  const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
  const res = await raw(port, {
    path: "/api/scans/scan-1/files?verdict=bogus",
  });
  expect(res.status).toBe(422);
  expect(errorCode(res)).toBe("invalid-request");
  const { error } = JSON.parse(res.body) as {
    error: { message: string };
  };
  expect(error.message).toContain('"verdict"');
  expect(error.message).toContain("flagged");
  expect(error.message).toContain("clean");
}

export function splitStep0025(): void {
  it("unknown api path → 404 JSON; POST on a static path → 405", async () => {
    const { port } = await serve();
    const missing = await raw(port, { path: "/api/nope" });
    expect(missing.status).toBe(404);
    expect(errorCode(missing)).toBe("not-found");
    const staticPost = await postJson(port, "/index.html", {});
    expect(staticPost.status).toBe(405);
  });
}
