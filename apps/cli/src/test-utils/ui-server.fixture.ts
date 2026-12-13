import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { Agent, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { vi } from "vitest";

import type { UiProgressEvent } from "../ui/dto.js";
import { uiReadStoreFrom } from "../ui/read.js";
import type { RunManager } from "../ui/run-operations.js";
import { createUiServer } from "../ui/server.js";

type UiServerHandle = Awaited<ReturnType<typeof createUiServer>>;

type UiServerOptions = Parameters<typeof createUiServer>[0];

// ── fixtures ──

export const INDEX_HTML = "<!doctype html><html><body>dash</body></html>";

export const MUTATION_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
};

// ── harness ──

interface FakeManager extends RunManager {
  readonly emit: (scanId: string, event: UiProgressEvent) => void;
  readonly subscriberCount: (scanId: string) => number;
  readonly unsubscribeSpies: (scanId: string) => number;
}

export const fakeManager = (over: Partial<RunManager> = {}): FakeManager => {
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

export const dirs: string[] = [];

export const stores: HistoryStore[] = [];

const handles: UiServerHandle[] = [];

const staticDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-ui-dist-"));
  await mkdir(join(dir, "assets"), { recursive: true });
  await writeFile(join(dir, "index.html"), INDEX_HTML);
  await writeFile(join(dir, "assets/app.js"), "console.log(1)");
  dirs.push(dir);
  return dir;
};

export const storeWith = (
  seed?: (store: HistoryStore) => void,
): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  seed?.(store);
  return store;
};

export const serve = async (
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

export const cleanupFixtures = async () => {
  for (const handle of handles.splice(0)) {
    await handle.close();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
};

// raw request helper — fetch() cannot set Host and normalizes paths.
export interface RawResponse {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
  /** Client-side port — same TCP connection means same localPort. */
  readonly localPort: number | undefined;
}

export const raw = (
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

export const postJson = (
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

export const errorCode = (res: RawResponse): string =>
  (JSON.parse(res.body) as { error: { code: string } }).error.code;

// ── SSE progress ──

export const SSE_HEADERS = { accept: "text/event-stream" };
