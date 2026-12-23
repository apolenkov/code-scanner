import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Agent, IncomingMessage } from "node:http";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { vi } from "vitest";

import type { UiProgressEvent } from "../../ui/cache-warning/dto.js";
import {
  createMutableArray,
  createMutableMap,
  type MutableMap,
} from "../../ui/lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../../ui/read/read.js";
import type { RunManager } from "../../ui/resume/run-operations.js";
import { createUiServer } from "../../ui/scan-deps/server.js";
import { forEachSequential } from "../async-fixture/async-fixture.js";
import { updateField } from "../async-fixture/mutable-fixture.js";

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

interface SubscriptionRegistry {
  readonly seq: { n: number };
  readonly subs: MutableMap<string, MutableMap<number, (e: UiProgressEvent) => void>>;
  readonly unsubs: MutableMap<string, number>;
}

const subscribeListener = (
  registry: SubscriptionRegistry,
  scanId: string,
  listener: (e: UiProgressEvent) => void,
): (() => void) => {
  updateField(registry.seq, "n", (currentValue) => currentValue + 1);
  const listenerId = registry.seq.n;
  const listeners =
    registry.subs.get(scanId) ?? createMutableMap<number, (e: UiProgressEvent) => void>();
  listeners.set(listenerId, listener);
  registry.subs.set(scanId, listeners);
  return () => {
    listeners.delete(listenerId);
    registry.unsubs.set(scanId, (registry.unsubs.get(scanId) ?? 0) + 1);
  };
};

export const fakeManager = (over: Partial<RunManager> = {}): FakeManager => {
  const registry: SubscriptionRegistry = {
    seq: { n: 0 },
    subs: createMutableMap<string, MutableMap<number, (e: UiProgressEvent) => void>>(),
    unsubs: createMutableMap<string, number>(),
  };
  return {
    start: vi.fn(() => Promise.resolve({ id: "scan-new" })),
    stop: vi.fn(() => Promise.resolve()),
    addStream: vi.fn(() => Promise.resolve({ jobId: 7 })),
    skipStream: vi.fn((_scanId: string, stream: string) => Promise.resolve({ skipped: stream })),
    retryStream: vi.fn(() => Promise.resolve({ jobId: 9 })),
    finishSkipped: vi.fn(() => Promise.resolve({ jobId: 10 })),
    exportReport: vi.fn(() => Promise.resolve({ outDir: "/out", files: ["index.html"] })),
    progress: vi.fn(() => undefined),
    subscribe: vi.fn((scanId: string, listener: (e: UiProgressEvent) => void) =>
      subscribeListener(registry, scanId, listener),
    ),
    emit: (scanId, event) => {
      Array.from(registry.subs.get(scanId)?.values() ?? []).forEach((l) => {
        l(event);
      });
    },
    subscriberCount: (scanId) => registry.subs.get(scanId)?.size ?? 0,
    unsubscribeSpies: (scanId) => registry.unsubs.get(scanId) ?? 0,
    ...over,
  };
};

export const dirs = createMutableArray<string>();

export const stores = createMutableArray<HistoryStore>();

const handles = createMutableArray<UiServerHandle>();

const staticDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-ui-dist-"));
  await mkdir(join(dir, "assets"), { recursive: true });
  await writeFile(join(dir, "index.html"), INDEX_HTML);
  await writeFile(join(dir, "assets/app.js"), "console.log(1)");
  dirs.push(dir);
  return dir;
};

export const storeWith = (seed?: (store: HistoryStore) => void): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  seed?.(store);
  return store;
};

export const serve = async (options: Partial<UiServerOptions> = {}): Promise<UiServerHandle> => {
  const handle = await createUiServer({
    store: options.store ?? uiReadStoreFrom(storeWith()),
    staticDir: options.staticDir ?? (await staticDir()),
    port: 0,
    ...options,
  });
  handles.push(handle);
  return handle;
};

export const cleanupFixtures = async (): Promise<void> => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  stores.splice(0).forEach((store) => {
    store.close();
  });
  await forEachSequential(dirs.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
};

// raw request helper — fetch() cannot set Host and normalizes paths.
export interface RawResponse {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
  /** Client-side port — same TCP connection means same localPort. */
  readonly localPort: number | undefined;
}

interface RawRequestInit {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  body?: string;
  agent?: Agent;
}

const handleRawResponse = (
  res: IncomingMessage,
  resolveRaw: (value: RawResponse | PromiseLike<RawResponse>) => void,
  rejectRaw: (reason?: unknown) => void,
): void => {
  // The socket detaches once the response ends — grab it now.
  const localPort = res.socket.localPort;
  const chunks = createMutableArray<Buffer>();
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => {
    resolveRaw({
      status: res.statusCode ?? 0,
      headers: res.headers,
      body: Buffer.concat(chunks).toString("utf8"),
      localPort,
    });
  });
  res.on("aborted", () => {
    rejectRaw(new Error("response aborted before completion"));
  });
};

export const raw = (port: number, init: RawRequestInit = {}): Promise<RawResponse> =>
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
        handleRawResponse(res, resolveRaw, rejectRaw);
      },
    );
    req.on("error", rejectRaw);
    if (init.body !== undefined) {
      req.write(init.body);
    }
    req.end();
  });

export const postJson = (port: number, path: string, body: unknown): Promise<RawResponse> =>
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
