import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { Agent, IncomingMessage, request } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "@codescan/core";
import type { HistoryStore, ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { completedGroup, scanInput } from "./test-utils/ui-fixtures.js";
import { UiApiError } from "./ui-api.js";
import type { DriftInfo, UiProgressEvent } from "./ui-dto.js";
import { uiReadStoreFrom } from "./ui-read.js";
import { createUiRunManager } from "./ui-run-manager.js";
import type { RunManager } from "./ui-run-operations.js";
import { createUiServer, readJsonBody } from "./ui-server.js";

type UiServerHandle = Awaited<ReturnType<typeof createUiServer>>;
type UiServerOptions = Parameters<typeof createUiServer>[0];

// ── fixtures ──

const INDEX_HTML = "<!doctype html><html><body>dash</body></html>";
const MUTATION_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
};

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

// ── harness ──

interface FakeManager extends RunManager {
  readonly emit: (scanId: string, event: UiProgressEvent) => void;
  readonly subscriberCount: (scanId: string) => number;
  readonly unsubscribeSpies: (scanId: string) => number;
}

const fakeManager = (over: Partial<RunManager> = {}): FakeManager => {
  const subs = new Map<string, Map<number, (e: UiProgressEvent) => void>>();
  const unsubs = new Map<string, number>();
  const seq = { n: 0 };
  return {
    start: vi.fn(() => Promise.resolve({ id: "scan-new" })),
    stop: vi.fn(() => Promise.resolve()),
    addStream: vi.fn(() => Promise.resolve({ jobId: 7 })),
    skipStream: vi.fn((_scanId: string, stream: string) =>
      Promise.resolve({ skipped: stream }),
    ),
    retryStream: vi.fn(() => Promise.resolve({ jobId: 9 })),
    finishSkipped: vi.fn(() => Promise.resolve({ jobId: 10 })),
    exportReport: vi.fn(() =>
      Promise.resolve({ outDir: "/out", files: ["index.html"] }),
    ),
    progress: vi.fn(() => undefined),
    subscribe: vi.fn(
      (scanId: string, listener: (e: UiProgressEvent) => void) => {
        seq.n += 1;
        const listenerId = seq.n;
        const set =
          subs.get(scanId) ?? new Map<number, (e: UiProgressEvent) => void>();
        set.set(listenerId, listener);
        subs.set(scanId, set);
        return () => {
          set.delete(listenerId);
          unsubs.set(scanId, (unsubs.get(scanId) ?? 0) + 1);
        };
      },
    ),
    emit: (scanId, event) => {
      for (const l of subs.get(scanId)?.values() ?? []) {
        l(event);
      }
    },
    subscriberCount: (scanId) => subs.get(scanId)?.size ?? 0,
    unsubscribeSpies: (scanId) => unsubs.get(scanId) ?? 0,
    ...over,
  };
};

const dirs: string[] = [];
const stores: HistoryStore[] = [];
const handles: UiServerHandle[] = [];

const staticDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-ui-dist-"));
  await mkdir(join(dir, "assets"), { recursive: true });
  await writeFile(join(dir, "index.html"), INDEX_HTML);
  await writeFile(join(dir, "assets/app.js"), "console.log(1)");
  dirs.push(dir);
  return dir;
};

const storeWith = (seed?: (store: HistoryStore) => void): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  seed?.(store);
  return store;
};

const serve = async (
  options: Partial<UiServerOptions> = {},
): Promise<UiServerHandle> => {
  const handle = await createUiServer({
    store: options.store ?? uiReadStoreFrom(storeWith()),
    staticDir: options.staticDir ?? (await staticDir()),
    port: 0,
    ...options,
  });
  handles.push(handle);
  return handle;
};

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

// raw request helper — fetch() cannot set Host and normalizes paths.
interface RawResponse {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
  /** Client-side port — same TCP connection means same localPort. */
  readonly localPort: number | undefined;
}

const raw = (
  port: number,
  init: {
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    body?: string;
    agent?: Agent;
  } = {},
): Promise<RawResponse> =>
  new Promise((resolveRaw, rejectRaw) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: init.method ?? "GET",
        path: init.path ?? "/",
        headers: init.headers ?? {},
        agent: init.agent,
      },
      (res) => {
        // The socket detaches once the response ends — grab it now.
        const localPort = res.socket.localPort;
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolveRaw({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
            localPort,
          }),
        );
        res.on("aborted", () =>
          rejectRaw(new Error("response aborted before completion")),
        );
      },
    );
    req.on("error", rejectRaw);
    if (init.body !== undefined) {
      req.write(init.body);
    }
    req.end();
  });

const postJson = (
  port: number,
  path: string,
  body: unknown,
): Promise<RawResponse> =>
  raw(port, {
    method: "POST",
    path,
    headers: MUTATION_HEADERS,
    body: JSON.stringify(body),
  });

const errorCode = (res: RawResponse): string =>
  (JSON.parse(res.body) as { error: { code: string } }).error.code;

// ── C6 gate through a real socket ──

describe("security gate over HTTP", () => {
  it("rejects foreign Host, wrong port and missing Host before any handler", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    expect((await raw(port, { headers: { host: "evil.com" } })).status).toBe(
      403,
    );
    expect(
      (await raw(port, { headers: { host: `127.0.0.1:${port + 1}` } })).status,
    ).toBe(403);
    const denied = await raw(port, { headers: { host: "evil.com" } });
    expect(errorCode(denied)).toBe("forbidden");
    // No CORS headers anywhere — the server never grants cross-origin.
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects OPTIONS and unknown methods with zero side effects", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    for (const method of ["OPTIONS", "PUT", "DELETE"]) {
      const res = await raw(port, { method, path: "/api/scans" });
      expect(res.status).toBe(403);
      expect(res.headers["access-control-allow-methods"]).toBeUndefined();
    }
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("enforces Origin byte-equality with Host", async () => {
    const { port } = await serve();
    expect(
      (
        await raw(port, {
          headers: { host: `127.0.0.1:${port}`, origin: "http://evil.com" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(port, {
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
          },
        })
      ).status,
    ).toBe(200);
  });

  it("blocks mutations without the mutation headers, before the handler", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const noCt = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { "x-codescan-request": "1" },
      body: "{}",
    });
    expect(noCt.status).toBe(403);
    const noCustom = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(noCustom.status).toBe(403);
    const form = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-codescan-request": "1",
      },
      body: "a=b",
    });
    expect(form.status).toBe(403);
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("answers a browser navigation without a token with a helpful HTML page", async () => {
    const { port } = await serve({ token: "tok-1" });
    const page = await raw(port, {
      path: "/",
      headers: { accept: "text/html,application/xhtml+xml" },
    });
    expect(page.status).toBe(403);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["content-security-policy"]).toContain("default-src");
    expect(page.body).toContain("code-scanner ui");
    expect(page.body).not.toContain("<script");
    expect(page.body).not.toContain("tok-1");
    const api = await raw(port, {
      path: "/api/health",
      headers: { accept: "application/json" },
    });
    expect(api.headers["content-type"]).toContain("application/json");
  });

  it("enforces the optional UI token on api and static alike", async () => {
    const { port } = await serve({ token: "tok-1" });
    expect((await raw(port, { path: "/api/health" })).status).toBe(403);
    expect((await raw(port, { path: "/" })).status).toBe(403);
    expect((await raw(port, { path: "/api/health?token=tok-1" })).status).toBe(
      200,
    );
    expect(
      (
        await raw(port, {
          path: "/api/health",
          headers: { "x-codescan-token": "tok-1" },
        })
      ).status,
    ).toBe(200);
  });
});

// ── token-mode browser handoff (cookie session) ──

const sessionCookieOf = (res: RawResponse): string => {
  const header = res.headers["set-cookie"];
  const line = (Array.isArray(header) ? header[0] : header) ?? "";
  return line.split(";")[0] ?? "";
};

describe("token-mode browser handoff", () => {
  const TOKEN = "tok-secret";

  it("bootstraps a session cookie via 303; cookie then serves assets, api and SSE", async () => {
    const store = uiReadStoreFrom(
      storeWith((s) => {
        s.openScan(scanInput());
        s.finishScan("scan-1", "stopped-deadline", null, 2000);
      }),
    );
    const { port } = await serve({ token: TOKEN, store });

    // Bootstrap: valid token on the dashboard root → session + 303.
    const boot = await raw(port, { path: `/?token=${TOKEN}&scan=scan-1` });
    expect(boot.status).toBe(303);
    expect(boot.headers.location).toBe("/?scan=scan-1");
    expect(boot.headers.location ?? "").not.toContain(TOKEN);
    expect(boot.headers["cache-control"]).toBe("no-store");
    expect(boot.headers["referrer-policy"]).toBe("no-referrer");
    const setCookie = boot.headers["set-cookie"];
    const line = (Array.isArray(setCookie) ? setCookie[0] : setCookie) ?? "";
    expect(line).toContain("HttpOnly");
    expect(line).toContain("SameSite=Strict");
    expect(line).toContain("Path=/");
    expect(line).not.toContain("Domain=");
    const cookie = sessionCookieOf(boot);
    expect(cookie).toMatch(
      new RegExp(String.raw`^codescan-ui-${String(port)}=\S+$`),
    );
    expect(cookie).not.toContain(TOKEN);

    // The cookie alone authenticates HTML assets, JSON api and SSE.
    const asset = await raw(port, {
      path: "/assets/app.js",
      headers: { cookie },
    });
    expect(asset.status).toBe(200);
    expect(asset.body).toBe("console.log(1)");
    expect(
      (await raw(port, { path: "/api/health", headers: { cookie } })).status,
    ).toBe(200);
    const sse = await raw(port, {
      path: "/api/scans/scan-1/progress",
      headers: { ...SSE_HEADERS, cookie },
    });
    expect(sse.status).toBe(200);
    expect(sse.headers["content-type"]).toContain("text/event-stream");
    expect(sse.body).toContain("event: done");

    // Without the cookie the same surface stays closed.
    expect((await raw(port, { path: "/assets/app.js" })).status).toBe(403);
    expect((await raw(port, { path: "/api/health" })).status).toBe(403);
    expect(
      (
        await raw(port, {
          path: "/",
          headers: { cookie: `codescan-ui-${String(port)}=x` },
        })
      ).status,
    ).toBe(403);

    // A cookie-authenticated mutation still dies on a foreign Origin.
    const foreign = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { ...MUTATION_HEADERS, cookie, origin: "http://evil.com" },
      body: "{}",
    });
    expect(foreign.status).toBe(403);

    // Wrong token bootstraps nothing; POST with a token is not a bootstrap.
    const bad = await raw(port, { path: "/?token=nope" });
    expect(bad.status).toBe(403);
    expect(bad.headers["set-cookie"]).toBeUndefined();
    const posted = await raw(port, {
      method: "POST",
      path: `/?token=${TOKEN}`,
      headers: MUTATION_HEADERS,
      body: "{}",
    });
    expect(posted.status).toBe(405);
    expect(posted.headers["set-cookie"]).toBeUndefined();

    // Query token keeps working for programmatic clients off the root —
    // without minting a cookie.
    const apiToken = await raw(port, { path: `/api/health?token=${TOKEN}` });
    expect(apiToken.status).toBe(200);
    expect(apiToken.headers["set-cookie"]).toBeUndefined();
  });

  it("rejects a session cookie minted by another server instance", async () => {
    const first = await serve({ token: TOKEN });
    const second = await serve({ token: TOKEN });
    const boot = await raw(first.port, { path: `/?token=${TOKEN}` });
    expect(boot.headers.location).toBe("/");
    const cookie = sessionCookieOf(boot);
    expect(
      (await raw(first.port, { path: "/api/health", headers: { cookie } }))
        .status,
    ).toBe(200);
    expect(
      (await raw(second.port, { path: "/api/health", headers: { cookie } }))
        .status,
    ).toBe(403);
  });
});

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

  it("serves the C10 history DTO from SQLite over real HTTP", async () => {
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
      agw: { checked: 2, skipped: 2, errors: 0 },
      oss: { checked: 1, skipped: 3, errors: 0 },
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

// ── write API delegation ──

describe("write API → RunManager", () => {
  it("POST /api/scans validates then delegates; 201 {id}", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const res = await postJson(port, "/api/scans?config=browser.json", {
      targetDir: "/repo",
      configPath: "body.json",
      config: "other.json",
      streams: ["oss", "pi", "agw"],
      ossTools: ["fio"],
    });
    expect(res.status).toBe(201);
    expect(JSON.parse(res.body)).toEqual({ id: "scan-new" });
    expect(manager.start).toHaveBeenCalledWith({
      targetDir: "/repo",
      streams: ["oss", "pi", "agw"],
      ossTools: ["fio"],
    });
  });

  it("invalid body → 422 without touching the manager; bad JSON → 400", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const invalid = await postJson(port, "/api/scans", {
      targetDir: "relative",
      streams: ["oss"],
    });
    expect(invalid.status).toBe(422);
    expect(errorCode(invalid)).toBe("invalid-request");
    const invalidTriage = await postJson(port, "/api/scans", {
      targetDir: "/repo",
      streams: ["pi"],
      piMode: "triage",
    });
    expect(invalidTriage.status).toBe(422);
    expect(errorCode(invalidTriage)).toBe("invalid-request");
    const malformed = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: MUTATION_HEADERS,
      body: "{nope",
    });
    expect(malformed.status).toBe(400);
    expect(errorCode(malformed)).toBe("invalid-json");
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("malformed JSON → 400 invalid-json on every mutation route, manager untouched", async () => {
    const manager = fakeManager();
    const { port } = await serve({
      // The sub-routes require the scan row before reading the body, so
      // scan-1 must exist for the body-reader check to be reached.
      store: uiReadStoreFrom(storeWith((s) => s.openScan(scanInput()))),
      runManager: manager,
    });
    for (const path of [
      "/api/scans",
      "/api/scans/scan-1/stop",
      "/api/scans/scan-1/streams",
      "/api/scans/scan-1/report",
    ]) {
      const res = await raw(port, {
        method: "POST",
        path,
        headers: MUTATION_HEADERS,
        body: "{broken",
      });
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe("invalid-json");
    }
    expect(manager.start).not.toHaveBeenCalled();
    expect(manager.stop).not.toHaveBeenCalled();
    expect(manager.addStream).not.toHaveBeenCalled();
    expect(manager.exportReport).not.toHaveBeenCalled();
  });

  it("maps manager errors: 409 scan-already-running, 409 head-drift details", async () => {
    const manager = fakeManager({
      start: vi.fn(() =>
        Promise.reject(
          new UiApiError("scan-already-running", "a scan is already running"),
        ),
      ),
      addStream: vi.fn(() =>
        Promise.reject(
          new UiApiError("head-drift", "HEAD moved", {
            headThen: "a",
            headNow: "b",
            filesAdded: 1,
            filesRemoved: 0,
            filesModified: 0,
          }),
        ),
      ),
    });
    const store = uiReadStoreFrom(storeWith((s) => s.openScan(scanInput())));
    const { port } = await serve({ store, runManager: manager });
    const conflict = await postJson(port, "/api/scans", {
      targetDir: "/repo",
      streams: ["agw"],
    });
    expect(conflict.status).toBe(409);
    expect(errorCode(conflict)).toBe("scan-already-running");

    const drift = await postJson(port, "/api/scans/scan-1/streams", {
      detectorId: "oss",
    });
    expect(drift.status).toBe(409);
    const driftDoc = JSON.parse(drift.body) as {
      error: { code: string; details: { headNow: string } };
    };
    expect(driftDoc.error.code).toBe("head-drift");
    expect(driftDoc.error.details.headNow).toBe("b");
  });

  it("stop → 202 stopping; add-stream → 202 {jobId}; report → 201 files", async () => {
    const manager = fakeManager();
    const store = uiReadStoreFrom(storeWith((s) => s.openScan(scanInput())));
    const { port } = await serve({ store, runManager: manager });

    const stop = await postJson(port, "/api/scans/scan-1/stop", {});
    expect(stop.status).toBe(202);
    expect(JSON.parse(stop.body)).toEqual({ status: "stopping" });
    expect(manager.stop).toHaveBeenCalledWith("scan-1");

    const add = await postJson(port, "/api/scans/scan-1/streams", {
      detectorId: "oss",
      acknowledgeDrift: true,
    });
    expect(add.status).toBe(202);
    expect(JSON.parse(add.body)).toEqual({ jobId: 7 });
    expect(manager.addStream).toHaveBeenCalledWith("scan-1", {
      detectorId: "oss",
      acknowledgeDrift: true,
    });

    const report = await postJson(port, "/api/scans/scan-1/report", {
      outDir: "/reports/out",
    });
    expect(report.status).toBe(201);
    expect(JSON.parse(report.body)).toEqual({
      outDir: "/out",
      files: ["index.html"],
    });
    expect(manager.exportReport).toHaveBeenCalledWith("scan-1", "/reports/out");
  });

  it("stop on an unknown scan → 404; writes without a manager → 503", async () => {
    const manager = fakeManager();
    const store = uiReadStoreFrom(storeWith((s) => s.openScan(scanInput())));
    const { port } = await serve({ store, runManager: manager });
    const missing = await postJson(port, "/api/scans/ghost/stop", {});
    expect(missing.status).toBe(404);
    expect(manager.stop).not.toHaveBeenCalledWith("ghost");

    const bare = await serve({ store: uiReadStoreFrom(seededBare()) });
    const unavailable = await postJson(bare.port, "/api/scans", {
      targetDir: "/repo",
      streams: ["agw"],
    });
    expect(unavailable.status).toBe(503);
    expect(errorCode(unavailable)).toBe("run-manager-unavailable");
  });

  it("a non-UiApiError from the manager → 500 internal without leaking detail", async () => {
    const manager = fakeManager({
      start: vi.fn(() => Promise.reject(new Error("/secret/path exploded"))),
    });
    const { port } = await serve({ runManager: manager });
    const res = await postJson(port, "/api/scans", {
      targetDir: "/repo",
      streams: ["agw"],
    });
    expect(res.status).toBe(500);
    expect(res.body).not.toContain("/secret/path");
    expect(errorCode(res)).toBe("internal");
  });
});

// ── request body limit (413) ──

/** Exactly `bytes` of valid JSON for POST /api/scans — an ignored `pad`
 * field fills the gap between the required fields and the limit. */
const scanBodyOfSize = (bytes: number): string => {
  const body = (pad: string): string =>
    JSON.stringify({ targetDir: "/repo", streams: ["oss"], pad });
  return body("x".repeat(bytes - body("").length));
};

/** POST a raw body with the mutation headers; `raw` rejects if the
 * socket dies before the response completes — a destroyed connection
 * must never masquerade as a 413. */
const postBody = (
  port: number,
  path: string,
  body: string,
  extraHeaders: Record<string, string> = {},
  agent?: Agent,
): Promise<RawResponse> =>
  raw(port, {
    method: "POST",
    path,
    headers: { ...MUTATION_HEADERS, ...extraHeaders },
    body,
    ...(agent === undefined ? {} : { agent }),
  });

describe("request body limit", () => {
  it("accepts a body of exactly 64 KiB and starts the scan", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const res = await postBody(port, "/api/scans", scanBodyOfSize(65_536), {
      "content-length": "65536",
    });
    expect(res.status).toBe(201);
    expect(manager.start).toHaveBeenCalledWith(
      expect.objectContaining({ targetDir: "/repo" }),
    );
  });

  it("one byte over → 413 payload-too-large, no scan, response not reset", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const res = await postBody(port, "/api/scans", scanBodyOfSize(65_537));
    expect(res.status).toBe(413);
    expect(errorCode(res)).toBe("payload-too-large");
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("one byte over with a declared Content-Length → 413, no scan", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const res = await postBody(port, "/api/scans", scanBodyOfSize(65_537), {
      "content-length": "65537",
    });
    expect(res.status).toBe(413);
    expect(errorCode(res)).toBe("payload-too-large");
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("an upload aborted below the cap still settles the body read", async () => {
    // A client that gives up mid-upload emits close without end, and the
    // socket error may never reach the request — the reader must settle
    // anyway or the awaiting route handler parks on a dead connection.
    const req = new IncomingMessage(new Socket());
    const body = readJsonBody(req);
    req.push(Buffer.from('{"targetDir":"/rep'));
    req.destroy();
    const outcome = await Promise.race([
      body.catch((error: unknown) => error),
      new Promise((resolveRace) =>
        setTimeout(() => resolveRace("still pending"), 250),
      ),
    ]);
    expect(outcome).toBeInstanceOf(UiApiError);
    expect(outcome).toMatchObject({ code: "invalid-request" });
  });

  it("a 413 carries Connection: close and the server drops the socket", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    // 256 KiB chunked (no Content-Length): the server must not read the
    // whole upload — it answers at the cap and closes the connection.
    const res = await postBody(port, "/api/scans", "x".repeat(262_144));
    expect(res.status).toBe(413);
    expect(errorCode(res)).toBe("payload-too-large");
    expect(res.headers.connection).toBe("close");
    expect(manager.start).not.toHaveBeenCalled();
  });
});

const seededBare = (): HistoryStore =>
  storeWith((s) => s.openScan(scanInput()));

// ── SSE progress ──

const SSE_HEADERS = { accept: "text/event-stream" };

const readSseUntilClose = (port: number, path: string): Promise<string> =>
  new Promise((resolveSse, rejectSse) => {
    const req = request(
      { host: "127.0.0.1", port, path, headers: SSE_HEADERS },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolveSse(Buffer.concat(chunks).toString("utf8")));
      },
    );
    req.on("error", rejectSse);
    req.end();
  });

describe("GET /api/scans/:id/progress (SSE)", () => {
  it("enriches subscribed progress with current gate state and retry attempts", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.recordGroup(
        "scan-1",
        completedGroup({ perStream: [["agw", "error"]] }),
      );
      s.finishScan("scan-1", "completed", null, 2000);
    });
    const progress = {
      done: 0,
      total: 1,
      perStream: {},
      phase: { name: "scan" },
      at: 2000,
    };
    const attempts = new Map([["agw", 1]]);
    const manager = fakeManager({
      progress: () => progress,
      retryAttempts: () => attempts,
      retryMaxAttempts: 3,
    });
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    const bodyPromise = readSseUntilClose(port, "/api/scans/scan-1/progress");
    await vi.waitFor(() => expect(manager.subscriberCount("scan-1")).toBe(1));
    store.recordGroup("scan-1", completedGroup());
    attempts.set("agw", 2);
    manager.emit("scan-1", {
      type: "progress",
      data: { ...progress, done: 1, at: 3000 },
    });
    manager.emit("scan-1", {
      type: "done",
      data: { status: "completed", at: 4000 },
    });
    const body = await bodyPromise;
    expect(body).toContain('"checkedByAll":0');
    expect(body).toContain('"checkedByAll":1');
    expect(body).toContain('"attempt":1');
    expect(body).toContain('"attempt":2');
    expect(body).toContain('"state":"ok"');
    expect(body).toContain('"errors":0');
    expect(body.match(/event: progress/gu)).toHaveLength(2);
    expect(body).toContain("event: done");
  });

  it("updates gates and exact intersection over SSE during a silent foreign retry", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput({ streams: ["agw", "oss"] }));
      s.recordGroup(
        "scan-1",
        completedGroup({
          perStream: [["agw", "error"]],
        }),
      );
      s.finishScan("scan-1", "completed", null, Date.now());
    });
    const owner = store.acquireRun("scan-1", "foreign-review-owner", 45_000);
    if (owner === undefined) throw new Error("expected the foreign lease");
    const runId = store.openStreamRun("scan-1", "agw", "agw@1", "subset-fp", {
      owner,
    });
    const active = { runId, stream: "agw" };
    const manager = createUiRunManager({ store, pollIntervalMs: 25 });
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    const observed = { body: "" };
    const stream = request(
      { host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" },
      (res) => {
        res.on("data", (chunk: Buffer) => {
          observed.body += chunk.toString("utf8");
        });
      },
    );
    stream.end();
    try {
      await vi.waitFor(() =>
        expect(observed.body).toContain('"checkedByAll":0'),
      );
      const snapshot = store.getScan("scan-1")?.progress;
      store.recordGroup(
        "scan-1",
        completedGroup({ perStream: [["agw", "checked"]] }),
        { owner, runId },
      );
      expect(store.getScan("scan-1")?.progress).toEqual(snapshot);
      await vi.waitFor(() =>
        expect(observed.body.match(/event: progress/gu)).toHaveLength(2),
      );
      const gateOnly = observed.body
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.slice(6)) as unknown)
        .at(-1);
      expect(gateOnly).toMatchObject({
        checkedByAll: 0,
        gates: { agw: { errors: 0, pendingFiles: 0, state: "ok" } },
      });
      store.finishScanRun(active.runId, {
        owner,
        status: "completed",
        markStream: active.stream,
      });
      active.runId = store.openStreamRun(
        "scan-1",
        "oss",
        "oss@1",
        "oss-subset-fp",
        { owner },
      );
      active.stream = "oss";
      store.recordGroup(
        "scan-1",
        completedGroup({ perStream: [["oss", "checked"]] }),
        { owner, runId: active.runId },
      );
      expect(store.getScan("scan-1")?.progress).toEqual(snapshot);
      await vi.waitFor(() =>
        expect(observed.body).toContain('"checkedByAll":1'),
      );
      expect(observed.body.match(/event: progress/gu)).toHaveLength(3);
      expect(observed.body).not.toContain("src/hr/payroll.ts");
    } finally {
      store.finishScanRun(active.runId, {
        owner,
        status: "completed",
        markStream: active.stream,
      });
      store.releaseRun(owner);
      try {
        await vi.waitFor(() => expect(observed.body).toContain("event: done"));
      } finally {
        stream.destroy();
      }
    }
  });

  it("terminal stopped-deadline scan → done status and close", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.finishScan("scan-1", "stopped-deadline", null, 2000);
    });
    const { port } = await serve({ store: uiReadStoreFrom(store) });
    const body = await readSseUntilClose(port, "/api/scans/scan-1/progress");
    expect(body).toContain("event: done");
    expect(body).toContain('"status":"stopped-deadline"');
  });

  it("activeJob (C8): streams live events even when scan row is terminal", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.finishScan("scan-1", "stopped-deadline", null, 2000);
    });
    const progress = {
      done: 5,
      total: 9,
      perStream: { oss: { checked: 5, skipped: 0, errors: 0 } },
      phase: { name: "scan" },
      at: 777,
    };
    const manager = fakeManager({ progress: vi.fn(() => progress) });
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    const body = await new Promise<string>((resolveSse, rejectSse) => {
      const req = request(
        { host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => {
            chunks.push(c);
            const text = Buffer.concat(chunks).toString("utf8");
            if (
              text.includes("event: progress") &&
              !text.includes("event: done")
            ) {
              manager.emit("scan-1", {
                type: "done",
                data: { status: "stopped-manual", at: 999 },
              });
            }
          });
          res.on("end", () =>
            resolveSse(Buffer.concat(chunks).toString("utf8")),
          );
        },
      );
      req.on("error", rejectSse);
      req.end();
    });
    expect(body).toContain("event: progress");
    expect(body).toContain('"done":5');
    expect(body).toContain("event: done");
    expect(body).toContain('"status":"stopped-manual"');
    expect(manager.subscribe).toHaveBeenCalledWith(
      "scan-1",
      expect.any(Function),
    );
  });

  it("foreign-owned running scan → snapshot progress from store counters", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.updateProgress("scan-1", 2, 3);
    });
    // runManager exists but reports no active job — the owner is another process.
    const manager = fakeManager();
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    const body = await new Promise<string>((resolveSse) => {
      const req = request(
        { host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => {
            chunks.push(c);
            if (
              Buffer.concat(chunks).toString("utf8").includes("event: progress")
            ) {
              req.destroy();
              resolveSse(Buffer.concat(chunks).toString("utf8"));
            }
          });
        },
      );
      req.end();
    });
    expect(body).toContain('"done":2');
    expect(body).toContain('"total":3');
  });

  it("client disconnect unsubscribes the runManager listener", async () => {
    const store = storeWith((s) => s.openScan(scanInput()));
    const manager = fakeManager({
      progress: vi.fn(() => ({
        done: 0,
        total: 3,
        perStream: {},
        phase: { name: "scan" },
        at: 1,
      })),
    });
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    await new Promise<void>((resolveSse) => {
      const req = request(
        { host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" },
        (res) => {
          res.on("data", () => {
            req.destroy();
            resolveSse();
          });
        },
      );
      req.end();
    });
    await vi.waitFor(() => {
      expect(manager.unsubscribeSpies("scan-1")).toBe(1);
    });
  });

  it("progress on unknown scan → 404 JSON (not SSE)", async () => {
    const { port } = await serve();
    const res = await raw(port, {
      path: "/api/scans/ghost/progress",
      headers: SSE_HEADERS,
    });
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe("not-found");
  });
});

// ── static through the composed server ──

describe("static + api composition", () => {
  it("serves the SPA at / and never applies api semantics to it", async () => {
    const { port } = await serve();
    const res = await raw(port, { path: "/" });
    expect(res.status).toBe(200);
    expect(res.headers["content-security-policy"]).toContain(
      "default-src 'self'",
    );
    expect(res.body).toBe(INDEX_HTML);
  });

  it("API ids never reach the filesystem: /api/scans/../../ is gate/404-bound", async () => {
    const { port } = await serve();
    const res = await raw(port, { path: "/api/scans/..%2Fsecret" });
    expect([400, 404, 422]).toContain(res.status);
  });
});
