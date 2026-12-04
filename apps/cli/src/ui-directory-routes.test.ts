import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { scanInput } from "./test-utils/ui-fixtures.js";
import { uiReadStoreFrom } from "./ui-read.js";
import { createUiServer } from "./ui-server.js";

type UiServerHandle = Awaited<ReturnType<typeof createUiServer>>;
const dirs: string[] = [];
const stores: HistoryStore[] = [];
const handles: UiServerHandle[] = [];

const serve = async (token?: string) => {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), "ui-directory-http-")),
  );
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
  for (const handle of handles.splice(0)) await handle.close();
  for (const store of stores.splice(0)) store.close();
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

interface RawResponse {
  readonly status: number;
  readonly body: unknown;
}

const raw = (
  port: number,
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<RawResponse> =>
  new Promise((resolveResponse, rejectResponse) => {
    const req = request(
      { host: "127.0.0.1", port, path, headers, method },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          try {
            const body: unknown = JSON.parse(
              Buffer.concat(chunks).toString("utf8"),
            );
            resolveResponse({ status: res.statusCode ?? 0, body });
          } catch (error) {
            rejectResponse(error);
          }
        });
        res.on("aborted", () => rejectResponse(new Error("response aborted")));
      },
    );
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
  });

  it("refuses folder browsing when the server runs without a token", async () => {
    const { port, home } = await serve();
    expect(
      await raw(port, `/api/fs?path=${encodeURIComponent(home)}`),
    ).toMatchObject({
      status: 403,
      body: { error: { code: "auth-required" } },
    });
  });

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

  it("routes the frozen scan manifest, an unfinished manifest and an unknown scan", async () => {
    const { port, store } = await serve();
    store.openScan(scanInput({ id: "frozen" }));
    store.recordManifest("frozen", [
      { path: "src/pending.ts", mode: 0o10_0644 },
    ]);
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
  });

  it("rejects mutations to both read-only routes after the common mutation guard", async () => {
    const { port } = await serve();
    const headers = {
      "content-type": "application/json",
      "x-codescan-request": "1",
    };
    for (const path of ["/api/fs", "/api/scans/frozen/planned"]) {
      expect(await raw(port, path, headers, "POST")).toMatchObject({
        status: 405,
        body: { error: { code: "method-not-allowed" } },
      });
    }
  });
});
