import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "@codescan/core";
import type { HistoryStore, ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import { completedGroup, scanInput } from "../../../test-utils/ui-api/ui-fixtures.js";
import {
  dirs,
  raw,
  serve,
  stores,
  storeWith,
} from "../../../test-utils/ui-api/ui-server.fixture.js";
import type { DriftInfo } from "../../cache-warning/dto.js";
import { createMutableArray } from "../../lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../../read/read.js";
import type {
  SplitObject0001Type,
  SplitObject0002Type,
  SplitObject0003Type,
  SplitStep0008Context,
  SplitStep0009Context,
  SplitStep0010Context,
  SplitStep0011Context,
  SplitStep0012Context,
} from "./helper-1.fixture.js";
import {
  finding,
  splitStep0001,
  splitStep0003,
  splitStep0006,
  splitStep0014,
  splitStep0017,
  splitStep0019,
  splitStep0022,
  splitStep0023,
  splitStep0025,
} from "./helper-1.fixture.js";

function splitStep0004(
  history: HistoryStore,
  finishedAt: number,
  runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>,
): void {
  history.recordReadVerdicts("contract-scan", [
    {
      path: "src/skipped.ts",
      verdict: "skipped",
      reason: "symlink",
      findingIds: [],
    },
    {
      path: "src/error.ts",
      verdict: "error",
      code: "file-read-failed",
      findingIds: [],
    },
  ]);
  splitStep0003(history, finishedAt, runIds);
}

function splitStep0005(
  history: HistoryStore,
  finishedAt: number,
  runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>,
): void {
  history.recordGroup(
    "contract-scan",
    completedGroup({
      paths: ["src/clean.ts"],
      sha256: "b".repeat(64),
      perStream: [
        ["agw", "checked"],
        ["oss", "checked"],
      ],
    }),
  );
  splitStep0004(history, finishedAt, runIds);
}

function splitStep0007(
  history: HistoryStore,
  finishedAt: number,
  runIds: import("../../lifecycle/mutable-array.js").MutableArray<number>,
): void {
  history.recordGroup(
    "contract-scan",
    completedGroup({
      paths: ["src/flagged.ts"],
      sha256: "c".repeat(64),
      findings: [finding({ paths: ["src/flagged.ts"] })],
      perStream: [
        ["agw", "checked"],
        ["oss", "skipped"],
      ],
    }),
  );
  splitStep0005(history, finishedAt, runIds);
}

function splitStep0008(splitContext: SplitStep0008Context): void {
  const { runIds, history, requestSnapshot, startedAt, finishedAt } = splitContext;
  runIds.push(
    history.openScan(
      scanInput({
        id: "contract-scan",
        targetDir: "/repos/contract-repo",
        streams: ["agw", "oss"],
        request: requestSnapshot,
        startedAt,
        total: 4,
      }),
    ),
  );
  splitStep0007(history, finishedAt, runIds);
}

async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { detail, runIds, finishedAt, response, port } = splitContext;
  expect(detail.runs.map((run) => run.runId)).toEqual(runIds);
  expect(detail.runs.map((run) => [run.kind, run.status])).toEqual([
    ["scan", "stopped-deadline"],
    ["stream", "completed"],
  ]);
  expect(detail.addedStreams).toEqual([{ detectorId: "oss", at: finishedAt + 1000 }]);
  expect(detail.activeJob).toBeNull();
  expect(detail.staleFindings).toBe(0);
  expect(response.body).not.toContain("SENSITIVE_");
  await splitStep0006(port);
}

async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { detail, runIds, finishedAt, response, port } = splitContext;
  expect(detail.usage).toEqual({
    piTokens: { input: 3, output: 4 },
    piCalls: 2,
    piAttempts: 2,
  });
  expect(detail.request).toEqual({
    streams: ["agw", "oss"],
    ossTools: ["gitleaks", "fio"],
    judge: "off",
    deadlineAt: "2026-09-23T08:00:00.000Z",
    detectors: ["agw@1.0.0", "oss@0.1.0+gl:0123456789abcdef"],
  });
  await splitStep0009({ detail, runIds, finishedAt, response, port });
}

async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { detail, startedAt, finishedAt, runIds, response, port } = splitContext;
  expect(detail.status).toBe("stopped-deadline");
  expect(detail.stopReason).toBe("deadline");
  expect(detail.startedAt).toBe(startedAt);
  expect(detail.finishedAt).toBe(finishedAt);
  expect(detail).not.toHaveProperty("head");
  expect(detail.counts).toMatchObject({ findings: 1, flagged: 1, files: 4 });
  expect(detail.coverage).toMatchObject({
    agw: { checked: 2, skipped: 1, errors: 1 },
    oss: { checked: 1, skipped: 2, errors: 1 },
  });
  await splitStep0010({ detail, runIds, finishedAt, response, port });
}

async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { response, startedAt, finishedAt, runIds, port } = splitContext;
  const detail = JSON.parse(response.body) as {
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
  await splitStep0011({ detail, startedAt, finishedAt, runIds, response, port });
}

async function splitStep0018(seeded: () => HistoryStore): Promise<void> {
  const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
  const all = JSON.parse((await raw(port, { path: "/api/scans/scan-1/findings" })).body) as {
    items: Finding[];
    total: number;
  };
  expect(all.total).toBe(1);
  const byKind = JSON.parse(
    (
      await raw(port, {
        path: "/api/scans/scan-1/findings?kind=credential-secret",
      })
    ).body,
  ) as { items: Finding[]; total: number };
  await splitStep0017(byKind, port);
}

function splitObject0001(): SplitObject0001Type {
  return {
    id: "scan-dead",
    request: {
      v: 1,
      streams: ["agw"],
      judge: "off",
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "domains",
        roster: "roster",
        customSpecs: "specs",
      },
      detectors: ["agw@1.0.0"],
    },
  };
}

function splitObject0002(): SplitObject0002Type {
  return {
    v: 1,
    streams: ["agw", "oss"],
    ossTools: ["gitleaks", "fio"],
    judge: "off",
    deadlineAt: "2026-09-23T08:00:00.000Z",
    maxFileBytes: 4096,
    inputHashes: {
      internalDomains: "SENSITIVE_DOMAIN_HASH",
      roster: "SENSITIVE_ROSTER_HASH",
      customSpecs: "SENSITIVE_SPEC_HASH",
    },
    detectors: ["agw@1.0.0", "oss@0.1.0+gl:0123456789abcdef"],
  };
}

function splitObject0003(): SplitObject0003Type {
  return {
    headThen: "a91c3f",
    headNow: "b22d4e",
    filesAdded: 1,
    filesRemoved: 0,
    filesModified: 2,
  };
}

export async function splitStep0020(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-dead-"));
  dirs.push(root);
  const dbPath = join(root, "history.db");
  const dead = openHistory(dbPath, { now: () => 1000 });
  stores.push(dead);
  dead.openScan(scanInput({ id: "scan-done", startedAt: 2000 }));
  dead.finishScan("scan-done", "completed", null, 3000);
  const deadToken = dead.acquireRun("scan-dead", "dead-owner", 45_000);
  if (deadToken === undefined) throw new Error("expected the run lease");
  dead.openScan(
    scanInput({
      ...splitObject0001(),
    }),
    deadToken,
  );
  await splitStep0001(dbPath);
}

async function splitStep0021(): Promise<void> {
  const startedAt = Date.parse("2026-09-23T07:00:00.000Z");
  const finishedAt = Date.parse("2026-09-23T08:15:00.000Z");
  const requestSnapshot: ScanRequestSnapshot = {
    ...splitObject0002(),
  };
  const runIds = createMutableArray<number>();
  const store = storeWith((history) => {
    splitStep0008({ runIds, history, requestSnapshot, startedAt, finishedAt });
  });
  const { port } = await serve({ store: uiReadStoreFrom(store) });
  const response = await raw(port, { path: "/api/scans/contract-scan" });
  expect(response.status).toBe(200);
  await splitStep0012({ response, startedAt, finishedAt, runIds, port });
}

async function splitStep0024(seeded: () => HistoryStore): Promise<void> {
  const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
  const detail = JSON.parse((await raw(port, { path: "/api/scans/scan-1" })).body) as {
    id: string;
    repoName: string;
    coverage: Record<string, { checked: number }>;
    counts: { findings: number; flagged: number; files: number };
    activeJob: unknown;
    runs: unknown[];
  };
  await splitStep0014(detail, port);
}

function splitStep0026(seeded: () => HistoryStore): void {
  it("drift endpoint: 503 without probe, DriftInfo with one, 422 not-a-repo", async () => {
    const store = uiReadStoreFrom(seeded());
    const noProbe = await serve({ store });
    expect((await raw(noProbe.port, { path: "/api/scans/scan-1/drift" })).status).toBe(503);

    const drift: DriftInfo = {
      ...splitObject0003(),
    };
    await splitStep0019(seeded, drift);
  });
  splitStep0025();
}

function splitStep0027(seeded: () => HistoryStore): void {
  it("bad query params → 422 invalid-request", async () => {
    await splitStep0022(seeded);
  });
  it("unknown verdict param → 422 naming the field and allowed values", async () => {
    await splitStep0023(seeded);
  });
  it("GET /api/streams returns the default catalog", async () => {
    const { port } = await serve();
    const doc = JSON.parse((await raw(port, { path: "/api/streams" })).body) as {
      options: { id: string; kind: string; tools?: string[] }[];
    };
    expect(doc.options.map((o) => o.id)).toEqual(["agw", "pi", "oss"]);
    expect(doc.options.find((o) => o.id === "oss")?.tools).toEqual(["gitleaks", "fio"]);
  });
  splitStep0026(seeded);
}

export function splitStep0028(seeded: () => HistoryStore): void {
  it("GET /api/scans/:id → detail; unknown id → 404 error envelope", async () => {
    await splitStep0024(seeded);
  });
  it("serves the history DTO from SQLite over real HTTP", async () => {
    await splitStep0021();
  });
  it("GET findings/files apply filters and page over stored rows", async () => {
    await splitStep0018(seeded);
  });
  splitStep0027(seeded);
}
