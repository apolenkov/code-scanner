import { Agent, IncomingMessage } from "node:http";
import { Socket } from "node:net";

import type { HistoryStore } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { scanInput } from "../test-utils/ui-fixtures.js";
import {
  cleanupFixtures,
  errorCode,
  fakeManager,
  MUTATION_HEADERS,
  postJson,
  raw,
  type RawResponse,
  serve,
  storeWith,
} from "../test-utils/ui-server.fixture.js";
import { UiApiError } from "./api.js";
import { uiReadStoreFrom } from "./read.js";
import { readJsonBody } from "./server.js";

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

const seededBare = (): HistoryStore =>
  storeWith((s) => s.openScan(scanInput()));

afterEach(cleanupFixtures);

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
