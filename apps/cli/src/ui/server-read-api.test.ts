import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "@codescan/core";
import type { HistoryStore, ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { completedGroup, scanInput } from "../test-utils/ui-fixtures.js";
import {
  cleanupFixtures,
  dirs,
  errorCode,
  postJson,
  raw,
  serve,
  stores,
  storeWith,
} from "../test-utils/ui-server.fixture.js";
import { UiApiError } from "./api.js";
import type { DriftInfo } from "./dto.js";
import { uiReadStoreFrom } from "./read.js";

const finding = (over: Partial<Finding> = {}): Finding => ({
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

afterEach(cleanupFixtures);

// ── read API contract ──

describe("read API", () => {
  const seeded = (): HistoryStore =>
    storeWith((store) => {
      store.openScan(scanInput({ id: "scan-1", headSha: "a91c3f" }));
      store.openScan(
        scanInput({
          id: "scan-2",
          targetDir: "/repos/billing",
          startedAt: 2000,
        }),
      );
      store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
      store.recordGroup(
        "scan-1",
        completedGroup({ paths: ["src/clean.ts"], sha256: "b".repeat(64) }),
      );
      store.updateProgress("scan-1", 1, 3);
    });

  it("GET /api/health → {ok:true, context} with no-store + nosniff", async () => {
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
  });

  it("GET /api/scans returns the canonical scans and total page", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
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
    const second = JSON.parse(
      (await raw(port, { path: "/api/scans?limit=1&offset=1" })).body,
    ) as { scans: { id: string }[]; total: number };
    expect(second.scans.map(({ id }) => id)).toEqual(["scan-1"]);
    expect(second.total).toBe(2);
  });

  it("marks a running scan with a dead lease as interrupted", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-ui-dead-"));
    dirs.push(root);
    const dbPath = join(root, "history.db");
    // A dead writer: heartbeat pinned far in the past under its own clock.
    const dead = openHistory(dbPath, { now: () => 1000 });
    stores.push(dead);
    dead.openScan(scanInput({ id: "scan-done", startedAt: 2000 }));
    dead.finishScan("scan-done", "completed", null, 3000);
    const deadToken = dead.acquireRun("scan-dead", "dead-owner", 45_000);
    if (deadToken === undefined) throw new Error("expected the run lease");
    dead.openScan(
      scanInput({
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
      }),
      deadToken,
    );
    // The reader's real clock makes the abandoned heartbeat stale.
    const reader = openHistory(dbPath);
    stores.push(reader);
    const { port } = await serve({ store: uiReadStoreFrom(reader) });

    const list = JSON.parse((await raw(port, { path: "/api/scans" })).body) as {
      scans: { id: string; interrupted?: boolean }[];
    };
    expect(list.scans.find((s) => s.id === "scan-dead")?.interrupted).toBe(
      true,
    );
    expect(list.scans.find((s) => s.id === "scan-done")).not.toHaveProperty(
      "interrupted",
    );
    const detail = JSON.parse(
      (await raw(port, { path: "/api/scans/scan-dead" })).body,
    ) as { interrupted?: boolean };
    expect(detail.interrupted).toBe(true);
  });

  it("GET /api/scans?repo= filters by repo substring", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const doc = JSON.parse(
      (await raw(port, { path: "/api/scans?repo=bill" })).body,
    ) as { scans: { id: string }[]; total: number };
    expect(doc.total).toBe(1);
    expect(doc.scans[0]?.id).toBe("scan-2");
  });

  it("GET /api/scans/:id → detail; unknown id → 404 error envelope", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const detail = JSON.parse(
      (await raw(port, { path: "/api/scans/scan-1" })).body,
    ) as {
      id: string;
      repoName: string;
      coverage: Record<string, { checked: number }>;
      counts: { findings: number; flagged: number; files: number };
      activeJob: unknown;
      runs: unknown[];
    };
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
  });

  it("serves the history DTO from SQLite over real HTTP", async () => {
    const startedAt = Date.parse("2026-09-23T07:00:00.000Z");
    const finishedAt = Date.parse("2026-09-23T08:15:00.000Z");
    const requestSnapshot: ScanRequestSnapshot = {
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
    const runIds: number[] = [];
    const store = storeWith((history) => {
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
      history.finishScan(
        "contract-scan",
        "stopped-deadline",
        {
          usage: { piTokens: { input: 3, output: 4 }, piCalls: 2 },
          diagnostics: [
            { path: "/SENSITIVE/path", message: "SENSITIVE_SUMMARY" },
          ],
          privateSummaryField: "SENSITIVE_EXTRA",
        },
        finishedAt,
      );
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
    });
    const { port } = await serve({ store: uiReadStoreFrom(store) });

    const response = await raw(port, { path: "/api/scans/contract-scan" });
    expect(response.status).toBe(200);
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
    expect(detail.runs.map((run) => run.runId)).toEqual(runIds);
    expect(detail.runs.map((run) => [run.kind, run.status])).toEqual([
      ["scan", "stopped-deadline"],
      ["stream", "completed"],
    ]);
    expect(detail.addedStreams).toEqual([
      { detectorId: "oss", at: finishedAt + 1000 },
    ]);
    expect(detail.activeJob).toBeNull();
    expect(detail.staleFindings).toBe(0);
    expect(response.body).not.toContain("SENSITIVE_");

    const fileResponse = await raw(port, {
      path: "/api/scans/contract-scan/files",
    });
    const filePage = JSON.parse(fileResponse.body) as {
      readonly total: number;
      readonly items: readonly Record<string, unknown>[];
    };
    expect(filePage.total).toBe(4);
    expect(filePage.items.map((file) => file.verdict).sort()).toEqual([
      "clean",
      "error",
      "flagged",
      "skipped",
    ]);
    expect(
      filePage.items.every((file) => typeof file.sha256 === "string"),
    ).toBe(true);
    expect(filePage.items.every((file) => !("findingIds" in file))).toBe(true);
  });

  it("GET findings/files apply filters and page over stored rows", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const all = JSON.parse(
      (await raw(port, { path: "/api/scans/scan-1/findings" })).body,
    ) as { items: Finding[]; total: number };
    expect(all.total).toBe(1);
    const byKind = JSON.parse(
      (
        await raw(port, {
          path: "/api/scans/scan-1/findings?kind=credential-secret",
        })
      ).body,
    ) as { items: Finding[]; total: number };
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
  });

  it("bad query params → 422 invalid-request", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    expect((await raw(port, { path: "/api/scans?limit=abc" })).status).toBe(
      422,
    );
    expect((await raw(port, { path: "/api/scans?limit=0" })).status).toBe(422);
    expect((await raw(port, { path: "/api/scans?offset=-1" })).status).toBe(
      422,
    );
    expect(
      (await raw(port, { path: "/api/scans?limit=1&offset=0" })).status,
    ).toBe(200);
    const res = await raw(port, { path: "/api/scans?status=bogus" });
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe("invalid-request");
    const { error } = JSON.parse(res.body) as {
      error: { message: string };
    };
    expect(error.message).toContain('"status"');
    expect(error.message).toContain("completed");
  });

  it("unknown verdict param → 422 naming the field and allowed values", async () => {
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
  });

  it("GET /api/streams returns the default catalog", async () => {
    const { port } = await serve();
    const doc = JSON.parse(
      (await raw(port, { path: "/api/streams" })).body,
    ) as { options: { id: string; kind: string; tools?: string[] }[] };
    expect(doc.options.map((o) => o.id)).toEqual(["agw", "pi", "oss"]);
    expect(doc.options.find((o) => o.id === "oss")?.tools).toEqual([
      "gitleaks",
      "fio",
    ]);
  });

  it("drift endpoint: 503 without probe, DriftInfo with one, 422 not-a-repo", async () => {
    const store = uiReadStoreFrom(seeded());
    const noProbe = await serve({ store });
    expect(
      (await raw(noProbe.port, { path: "/api/scans/scan-1/drift" })).status,
    ).toBe(503);

    const drift: DriftInfo = {
      headThen: "a91c3f",
      headNow: "b22d4e",
      filesAdded: 1,
      filesRemoved: 0,
      filesModified: 2,
    };
    const withProbe = await serve({
      store: uiReadStoreFrom(seeded()),
      driftProbe: () => Promise.resolve(drift),
    });
    const res = await raw(withProbe.port, { path: "/api/scans/scan-1/drift" });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual(drift);

    const notRepo = await serve({
      store: uiReadStoreFrom(seeded()),
      driftProbe: () =>
        Promise.reject(new UiApiError("not-a-repo", "not a git repository")),
    });
    const denied = await raw(notRepo.port, { path: "/api/scans/scan-1/drift" });
    expect(denied.status).toBe(422);
    expect(errorCode(denied)).toBe("not-a-repo");
  });

  it("unknown api path → 404 JSON; POST on a static path → 405", async () => {
    const { port } = await serve();
    const missing = await raw(port, { path: "/api/nope" });
    expect(missing.status).toBe(404);
    expect(errorCode(missing)).toBe("not-found");
    const staticPost = await postJson(port, "/index.html", {});
    expect(staticPost.status).toBe(405);
  });
});
