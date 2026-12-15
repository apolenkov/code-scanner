import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { scanInput } from "../../test-utils/ui-api/ui-fixtures.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiServer } from "../scan-deps/server.js";

type UiServerHandle = Awaited<ReturnType<typeof createUiServer>>;
const dirs = createMutableArray<string>();
const stores = createMutableArray<HistoryStore>();
const handles = createMutableArray<UiServerHandle>();

const serve = async (token?: string) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "ui-directory-http-")));
  dirs.push(dir);
  const home = join(dir, "home");
  await mkdir(home);
  const store = openHistory(":memory:");
  stores.push(store);
  const homeDir = vi.fn(() => home);
  const handle = await createUiServer({
    store: uiReadStoreFrom(store),
    staticDir: dir,
    port: 0,
    homeDir,
    ...(token === undefined ? {} : { token }),
  });
  handles.push(handle);
  return { ...handle, store, home, homeDir };
};

afterEach(async () => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  stores.splice(0).forEach((store) => {
    store.close();
  });
  await forEachSequential(dirs.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
});

interface RawResponse {
  readonly status: number;
  readonly body: unknown;
}

const raw = (
  ...[port, path, headers = {}, method = "GET"]: [
    port: number,
    path: string,
    headers?: Record<string, string>,
    method?: string,
  ]
): Promise<RawResponse> =>
  new Promise((resolveResponse, rejectResponse) => {
    const req = request({ host: "127.0.0.1", port, path, headers, method }, (res) => {
      const chunks = createMutableArray<Buffer>();
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        try {
          const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          resolveResponse({ status: res.statusCode ?? 0, body });
        } catch (error) {
          rejectResponse(error instanceof Error ? error : new Error(String(error)));
        }
      });
      res.on("aborted", () => rejectResponse(new Error("response aborted")));
    });
    req.on("error", rejectResponse);
    req.end();
  });

describe("directory and planned API over HTTP", () => {
  it("guards fs reads by Host, Origin and token before touching the home tree", async () => {
    const { port, home, homeDir } = await serve("synthetic-token");
    const authenticated = { "x-codescan-token": "synthetic-token" };
    const foreignHost = await raw(port, "/api/fs", {
      ...authenticated,
      host: "foreign.example",
    });
    await splitStep0005({ foreignHost, port, authenticated, homeDir, home });
  });

  it("refuses folder browsing when the server runs without a token", async () => {
    const { port, home } = await serve();
    expect(await raw(port, `/api/fs?path=${encodeURIComponent(home)}`)).toMatchObject({
      status: 403,
      body: { error: { code: "auth-required" } },
    });
  });

  splitStep0004();
});

interface SplitStep0001Context {
  readonly port: number;
  readonly homeDir: import("vitest").Mock<() => string>;
  readonly authenticated: { "x-codescan-token": string };
  readonly home: string;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { port, homeDir, authenticated, home } = splitContext;
  expect(await raw(port, "/api/fs")).toMatchObject({
    status: 403,
    body: { error: { code: "unauthorized" } },
  });
  expect(homeDir).not.toHaveBeenCalled();
  expect(
    await raw(port, "/api/fs", {
      ...authenticated,
      origin: `http://127.0.0.1:${String(port)}`,
    }),
  ).toEqual({
    status: 200,
    body: { path: home, parent: null, entries: [] },
  });
}

async function splitStep0002(): Promise<void> {
  const { port, store } = await serve();
  store.openScan(scanInput({ id: "frozen" }));
  store.recordManifest("frozen", [{ path: "src/pending.ts", mode: 0o10_0644 }]);
  store.openScan(scanInput({ id: "incomplete" }));
  expect(await raw(port, "/api/scans/frozen/planned")).toEqual({
    status: 200,
    body: { paths: ["src/pending.ts"], truncated: false },
  });
  expect(await raw(port, "/api/scans/incomplete/planned")).toEqual({
    status: 200,
    body: { paths: [], truncated: false },
  });
  expect(await raw(port, "/api/scans/missing/planned")).toMatchObject({
    status: 404,
    body: { error: { code: "not-found" } },
  });
}

function splitStep0003(): void {
  it("routes the frozen scan manifest, an unfinished manifest and an unknown scan", async () => {
    await splitStep0002();
  });
  it("rejects mutations to both read-only routes after the common mutation guard", async () => {
    const { port } = await serve();
    const headers = {
      "content-type": "application/json",
      "x-codescan-request": "1",
    };
    await forEachSequential(["/api/fs", "/api/scans/frozen/planned"], async (path) => {
      expect(await raw(port, path, headers, "POST")).toMatchObject({
        status: 405,
        body: { error: { code: "method-not-allowed" } },
      });
    });
  });
}

function splitStep0004(): void {
  it.each(["..", "%2e%2e"])(
    "preserves query traversal %s for the filesystem guard",
    async (segment) => {
      const { port, home } = await serve("synthetic-token");
      expect(
        await raw(port, `/api/fs?path=${encodeURIComponent(home)}/${segment}`, {
          "x-codescan-token": "synthetic-token",
        }),
      ).toMatchObject({
        status: 403,
        body: { error: { code: "outside-home" } },
      });
    },
  );
  splitStep0003();
}

interface SplitStep0005Context {
  readonly foreignHost: RawResponse;
  readonly port: number;
  readonly authenticated: { "x-codescan-token": string };
  readonly homeDir: import("vitest").Mock<() => string>;
  readonly home: string;
}
async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { foreignHost, port, authenticated, homeDir, home } = splitContext;
  expect(foreignHost).toMatchObject({
    status: 403,
    body: { error: { code: "forbidden" } },
  });
  const foreignOrigin = await raw(port, "/api/fs", {
    ...authenticated,
    origin: "http://foreign.example",
  });
  expect(foreignOrigin).toMatchObject({
    status: 403,
    body: { error: { code: "forbidden" } },
  });
  await splitStep0001({ port, homeDir, authenticated, home });
}
