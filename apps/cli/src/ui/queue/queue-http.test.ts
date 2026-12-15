import { describe, expect, it, vi } from "vitest";

import { queueFixture, queueRequest } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiServer } from "../scan-deps/server.js";

type QueueFixture = Awaited<ReturnType<typeof queueFixture>>;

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
      const request = {
        targetDir: fixture.repo,
        streams: ["oss"],
        ossTools: ["fio"],
      };
      const first = await queueRequest(url, "api/scans", request);
      expect(first).toMatchObject({
        status: 201,
        body: { id: expect.any(String) as unknown },
      });
      await splitStep0019({ fixture, url, request, first });
    });
  });

  it("keeps queue reads under the Origin guard and rejects unsupported methods", async () => {
    await withServer(async (_fixture, url) => {
      const foreign = await fetch(`${url}api/queue`, {
        headers: { origin: "http://foreign.example" },
      });
      expect(foreign.status).toBe(403);
      expect(await foreign.json()).toMatchObject({
        error: { code: "forbidden" },
      });
      await splitStep0020(url);
    });
  });
});

async function splitStep0001(
  fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >,
  url: string,
  secondId: string,
): Promise<void> {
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
}

interface SplitStep0002Context {
  readonly url: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly secondId: string;
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { url, thirdId, fixture, secondId } = splitContext;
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
  await splitStep0001(fixture, url, secondId);
}

interface SplitStep0003Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  expect(await queueRequest(url, `api/queue/${secondId}`)).toEqual({
    status: 200,
    body: { state: "queued", position: 1 },
  });
  await splitStep0002({ url, thirdId, fixture, secondId });
}

interface SplitStep0004Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0003({ url, secondId, thirdId, fixture });
}

interface SplitStep0005Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0004({ url, secondId, thirdId, fixture });
}

interface SplitStep0006Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0005({ url, secondId, thirdId, fixture });
}

interface SplitStep0007Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0006({ url, secondId, thirdId, fixture });
}

interface SplitStep0008Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0007({ url, secondId, thirdId, fixture });
}

interface SplitStep0009Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0008({ url, secondId, thirdId, fixture });
}

interface SplitStep0010Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0009({ url, secondId, thirdId, fixture });
}

interface SplitStep0011Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0010({ url, secondId, thirdId, fixture });
}

interface SplitStep0012Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0011({ url, secondId, thirdId, fixture });
}

interface SplitStep0013Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0012({ url, secondId, thirdId, fixture });
}

interface SplitStep0014Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0014(splitContext: SplitStep0014Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0013({ url, secondId, thirdId, fixture });
}

interface SplitStep0015Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0014({ url, secondId, thirdId, fixture });
}

interface SplitStep0016Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0016(splitContext: SplitStep0016Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0015({ url, secondId, thirdId, fixture });
}

interface SplitStep0017Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0017(splitContext: SplitStep0017Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0016({ url, secondId, thirdId, fixture });
}

interface SplitStep0018Context {
  readonly url: string;
  readonly secondId: string;
  readonly thirdId: string;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
}
async function splitStep0018(splitContext: SplitStep0018Context): Promise<void> {
  const { url, secondId, thirdId, fixture } = splitContext;
  await splitStep0017({ url, secondId, thirdId, fixture });
}

type SplitObject0001Type = Pick<
  {
    status: number;
    body: {
      active: { scanId: string; targetDir: string; repoName: string };
      items: (
        | {
            ticketId: string;
            position: number;
            targetDir: string;
            repoName: string;
            enqueuedAt: unknown;
          }
        | {
            ticketId: string;
            position: number;
            targetDir?: never;
            repoName?: never;
            enqueuedAt?: never;
          }
      )[];
    };
  },
  "body"
>;
interface SplitObject0001Context {
  readonly first: { readonly status: number; readonly body: unknown };
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly secondId: string;
  readonly thirdId: string;
}
function splitObject0001(splitContext: SplitObject0001Context): SplitObject0001Type {
  const { first, fixture, secondId, thirdId } = splitContext;
  return {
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
  };
}

interface SplitStep0019Context {
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly url: string;
  readonly request: { targetDir: string; streams: string[]; ossTools: string[] };
  readonly first: { readonly status: number; readonly body: unknown };
}
async function splitStep0019(splitContext: SplitStep0019Context): Promise<void> {
  const { fixture, url, request, first } = splitContext;
  await vi.waitFor(() => expect(fixture.waiting).toHaveLength(1));
  const second = await queueRequest(url, "api/scans", request);
  expect(second).toMatchObject({
    status: 202,
    body: { queued: true, position: 1 },
  });
  const secondId = ticketId(second.body);
  const third = await queueRequest(url, "api/scans", request);
  const thirdId = ticketId(third.body);
  expect(third).toMatchObject({ status: 202, body: { position: 2 } });
  expect(await queueRequest(url, "api/queue")).toMatchObject({
    status: 200,
    ...splitObject0001({ first, fixture, secondId, thirdId }),
  });
  await splitStep0018({ url, secondId, thirdId, fixture });
}

async function splitStep0020(url: string): Promise<void> {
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
}
