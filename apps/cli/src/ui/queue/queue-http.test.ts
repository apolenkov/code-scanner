import { describe, expect, it, vi } from "vitest";

import {
  type QueueFixture,
  queueFixture,
  queueRequest,
} from "../../test-utils/ui-api/ui-queue-fixture.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiServer } from "../scan-deps/server.js";

const withServer = async (
  check: (fixture: QueueFixture, url: string) => Promise<void>,
): Promise<void> => {
  const fixture = await queueFixture();
  try {
    const server = await createUiServer({
      store: uiReadStoreFrom(fixture.store),
      runManager: fixture.manager,
      staticDir: fixture.root,
      homeDir: () => fixture.root,
      port: 0,
    });
    try {
      await check(fixture, server.url);
    } finally {
      await server.close();
    }
  } finally {
    await fixture.close();
  }
};

const requestFor = (fixture: QueueFixture): StartScanRequest => ({
  targetDir: fixture.repo,
  streams: ["oss"],
  ossTools: ["fio"],
});

const ticketId = (body: unknown): string => {
  expect(body).toMatchObject({
    queued: true,
    ticketId: expect.any(String) as unknown,
  });
  return (body as { ticketId: string }).ticketId;
};

describe("scan queue over HTTP", { timeout: 30_000 }, () => {
  it("accepts a busy scan with 202, exposes tickets, cancels a queued request and starts the next scan automatically", async () => {
    await withServer(async (fixture, url) => {
      const request = requestFor(fixture);
      const first = await startInitialScan(url, request);
      const { secondId, thirdId } = await enqueueTwoTickets(fixture, url, request);
      await expectQueueSnapshot({ url, first, fixture, secondId, thirdId });
      await expectQueuedTicketAndCancellation(url, secondId, thirdId);
      await expectNextTicketStarts(fixture, url, secondId);
    });
  });
});

describe("scan queue Origin guard", { timeout: 30_000 }, () => {
  it("keeps queue reads under the Origin guard", async () => {
    await withServer(async (_fixture, url) => {
      const foreign = await fetch(`${url}api/queue`, {
        headers: { origin: "http://foreign.example" },
      });
      expect(foreign.status).toBe(403);
      expect(await foreign.json()).toMatchObject({
        error: { code: "forbidden" },
      });
    });
  });
});

describe("scan queue HTTP method rejection", { timeout: 30_000 }, () => {
  it("rejects unsupported methods", async () => {
    await withServer(async (_fixture, url) => {
      const deniedDelete = await fetch(`${url}api/queue/ticket`, {
        method: "DELETE",
      });
      expect(deniedDelete.status).toBe(403);
      expect(await deniedDelete.json()).toMatchObject({
        error: { code: "forbidden" },
      });
      expect(await queueRequest(url, "api/queue", {})).toMatchObject({
        status: 405,
        body: { error: { code: "method-not-allowed" } },
      });
      expect(await queueRequest(url, "api/queue/missing")).toMatchObject({
        status: 404,
        body: { error: { code: "not-found" } },
      });
    });
  });
});

const startInitialScan = async (
  url: string,
  request: StartScanRequest,
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const first = await queueRequest(url, "api/scans", request);
  expect(first).toMatchObject({
    status: 201,
    body: { id: expect.any(String) as unknown },
  });
  return first;
};

const enqueueTwoTickets = async (
  fixture: QueueFixture,
  url: string,
  request: StartScanRequest,
): Promise<{ readonly secondId: string; readonly thirdId: string }> => {
  await vi.waitFor(() => {
    expect(fixture.waiting).toHaveLength(1);
  });
  const second = await queueRequest(url, "api/scans", request);
  expect(second).toMatchObject({
    status: 202,
    body: { queued: true, position: 1 },
  });
  const secondId = ticketId(second.body);
  const third = await queueRequest(url, "api/scans", request);
  const thirdId = ticketId(third.body);
  expect(third).toMatchObject({ status: 202, body: { position: 2 } });
  return { secondId, thirdId };
};

interface QueueSnapshotContext {
  readonly url: string;
  readonly first: { readonly status: number; readonly body: unknown };
  readonly fixture: QueueFixture;
  readonly secondId: string;
  readonly thirdId: string;
}

const expectQueueSnapshot = async (context: QueueSnapshotContext): Promise<void> => {
  const { url, first, fixture, secondId, thirdId } = context;
  expect(await queueRequest(url, "api/queue")).toMatchObject({
    status: 200,
    body: {
      active: {
        scanId: (first.body as { id: string }).id,
        targetDir: fixture.repo,
        repoName: "repo",
      },
      items: [
        {
          ticketId: secondId,
          position: 1,
          targetDir: fixture.repo,
          repoName: "repo",
          enqueuedAt: expect.any(Number) as unknown,
        },
        { ticketId: thirdId, position: 2 },
      ],
    },
  });
};

const expectQueuedTicketAndCancellation = async (
  url: string,
  secondId: string,
  thirdId: string,
): Promise<void> => {
  expect(await queueRequest(url, `api/queue/${secondId}`)).toEqual({
    status: 200,
    body: { state: "queued", position: 1 },
  });
  expect(await queueRequest(url, `api/queue/${thirdId}/cancel`, {})).toEqual({
    status: 200,
    body: {},
  });
  expect(await queueRequest(url, `api/queue/${thirdId}`)).toEqual({
    status: 200,
    body: { state: "cancelled" },
  });
  expect(await queueRequest(url, `api/queue/${thirdId}/cancel`, {})).toMatchObject({
    status: 409,
    body: { error: { code: "not-queued" } },
  });
};

const expectNextTicketStarts = async (
  fixture: QueueFixture,
  url: string,
  secondId: string,
): Promise<void> => {
  fixture.waiting[0]?.();
  await vi.waitFor(async () => {
    expect(await queueRequest(url, `api/queue/${secondId}`)).toMatchObject({
      status: 200,
      body: { state: "started", scanId: expect.any(String) as unknown },
    });
  });
  expect((await queueRequest(url, "api/queue")).body).toMatchObject({
    items: [],
  });
  expect(await queueRequest(url, `api/queue/${secondId}/cancel`, {})).toMatchObject({
    status: 409,
    body: { error: { code: "not-queued" } },
  });
};
