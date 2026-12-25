import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupFixtures,
  dirs,
  errorCode,
  postJson,
  raw,
  serve,
  stores,
  storeWith,
} from "../../test-utils/ui/ui-server.fixture.js";
import type { DriftInfo } from "../contract/dto.js";
import { uiReadStoreFrom } from "../read/read.js";
import { UiApiError } from "../requests/api.js";
import {
  type ContractScanDetail,
  expectContractScanOutcome,
  expectContractScanReport,
} from "./server-read-api-test/read-api-checks.fixture.js";
import {
  sampleDrift,
  seedDeadLeaseHistory,
  seedScanHistory,
  serveContractHistory,
} from "./server-read-api-test/read-api-history.fixture.js";

afterEach(cleanupFixtures);

const seeded = (): HistoryStore => storeWith(seedScanHistory);

describe("read API — health and streams", () => {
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

  it("GET /api/streams returns the default catalog", async () => {
    const { port } = await serve();
    const doc = JSON.parse((await raw(port, { path: "/api/streams" })).body) as {
      options: { id: string; kind: string; tools?: string[] }[];
    };
    expect(doc.options.map((o) => o.id)).toEqual(["agw", "pi", "oss"]);
    expect(doc.options.find((o) => o.id === "oss")?.tools).toEqual(["gitleaks", "fio"]);
  });
});

describe("read API — scan list", () => {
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
    const second = JSON.parse((await raw(port, { path: "/api/scans?limit=1&offset=1" })).body) as {
      scans: { id: string }[];
      total: number;
    };
    expect(second.scans.map(({ id }) => id)).toEqual(["scan-1"]);
    expect(second.total).toBe(2);
  });

  it("GET /api/scans?repo= filters by repo substring", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const doc = JSON.parse((await raw(port, { path: "/api/scans?repo=bill" })).body) as {
      scans: { id: string }[];
      total: number;
    };
    expect(doc.total).toBe(1);
    expect(doc.scans[0]?.id).toBe("scan-2");
  });
});

describe("read API — interrupted scan", () => {
  it("marks a running scan with a dead lease as interrupted", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-ui-dead-"));
    dirs.push(root);
    const dbPath = join(root, "history.db");
    seedDeadLeaseHistory(dbPath);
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
  });
});

describe("read API — scan detail", () => {
  it("GET /api/scans/:id → detail", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const detail = JSON.parse((await raw(port, { path: "/api/scans/scan-1" })).body) as {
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
  });
});

describe("read API — history contract", () => {
  it("serves the history DTO from SQLite over real HTTP", async () => {
    const { port, startedAt, finishedAt, runIds } = await serveContractHistory();
    const response = await raw(port, { path: "/api/scans/contract-scan" });
    expect(response.status).toBe(200);
    const detail = JSON.parse(response.body) as ContractScanDetail;
    expectContractScanOutcome(detail, { startedAt, finishedAt });
    expectContractScanReport(detail, { finishedAt, runIds, response });
  });

  it("GET /api/scans/:id/files lists verdicts without finding ids", async () => {
    const { port } = await serveContractHistory();
    const fileResponse = await raw(port, {
      path: "/api/scans/contract-scan/files",
    });
    const filePage = JSON.parse(fileResponse.body) as {
      readonly total: number;
      readonly items: readonly Record<string, unknown>[];
    };
    expect(filePage.total).toBe(4);
    expect(
      filePage.items
        .map((file) => file.verdict)
        .toSorted((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(["clean", "error", "flagged", "skipped"]);
    expect(filePage.items.every((file) => typeof file.sha256 === "string")).toBe(true);
    expect(filePage.items.every((file) => !("findingIds" in file))).toBe(true);
  });
});

describe("read API — findings filter", () => {
  it("GET /api/scans/:id/findings applies the kind filter", async () => {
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
    expect(byKind.total).toBe(0);
  });
});

describe("read API — files filter", () => {
  it("GET /api/scans/:id/files applies the verdict filter", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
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
});

describe("read API — query validation", () => {
  it("bad query params → 422 invalid-request", async () => {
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
  });
});

describe("read API — verdict validation", () => {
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
});

describe("read API — drift endpoint", () => {
  it("drift endpoint returns 503 without a probe", async () => {
    const store = uiReadStoreFrom(seeded());
    const noProbe = await serve({ store });
    expect((await raw(noProbe.port, { path: "/api/scans/scan-1/drift" })).status).toBe(503);
  });

  it("drift endpoint returns DriftInfo from the probe", async () => {
    const drift: DriftInfo = sampleDrift();
    const withProbe = await serve({
      store: uiReadStoreFrom(seeded()),
      driftProbe: () => Promise.resolve(drift),
    });
    const res = await raw(withProbe.port, { path: "/api/scans/scan-1/drift" });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual(drift);
  });

  it("drift endpoint rejects a non-git repo with 422 not-a-repo", async () => {
    const notRepo = await serve({
      store: uiReadStoreFrom(seeded()),
      driftProbe: () => Promise.reject(new UiApiError("not-a-repo", "not a git repository")),
    });
    const denied = await raw(notRepo.port, { path: "/api/scans/scan-1/drift" });
    expect(denied.status).toBe(422);
    expect(errorCode(denied)).toBe("not-a-repo");
  });
});

describe("read API — unknown paths", () => {
  it("unknown scan id → 404 error envelope", async () => {
    const { port } = await serve({ store: uiReadStoreFrom(seeded()) });
    const missing = await raw(port, { path: "/api/scans/nope" });
    expect(missing.status).toBe(404);
    expect(errorCode(missing)).toBe("not-found");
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
