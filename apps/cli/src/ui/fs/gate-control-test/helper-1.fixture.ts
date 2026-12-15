import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { DetectorId } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import type { BuiltDetectors, DetectorsInput } from "../../../stream-activity/wire-detectors.js";
import { setField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import type { ApiScanDetail, ProgressDto } from "../../cache-warning/dto.js";
import {
  createMutableArray,
  createMutableSet,
  type MutableArray,
  type MutableSet,
} from "../../lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../../read/read.js";
import { createUiRunManager } from "../../resume/run-manager.js";
import { createUiServer } from "../../scan-deps/server.js";

export const TOKEN = "gate-control-test-token";

export const SCAN_TIMEOUT_MS = 30_000;

const POLL_MS = 25;

const GIT_COMMAND = "/usr/bin/git";

const AUTH_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
  "x-codescan-token": TOKEN,
};

export const roots = createMutableArray<string>();

export const stores = createMutableArray<ReturnType<typeof openHistory>>();

export const managers = createMutableArray<ReturnType<typeof createUiRunManager>>();

export const handles = createMutableArray<Awaited<ReturnType<typeof createUiServer>>>();

const git = (cwd: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, [...args], { cwd, stdio: "ignore" });
};

export const makeRepo = async (root: string): Promise<string> => {
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  await writeFile(join(repo, "a.ts"), "export const a = 1;\n");
  await writeFile(join(repo, "b.ts"), "export const b = 2;\n");
  git(repo, ["init", "--quiet"]);
  git(repo, ["config", "user.email", "test@example.invalid"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "--quiet", "--allow-empty", "-m", "fixture"]);
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { dir: join(root, "cache") } }),
  );
  return repo;
};

export interface StubControl {
  /** Paths the stream errors on (once each, then succeeds). */
  readonly failPaths: MutableSet<string>;
  /** Paths held until release (files land only per completed group). */
  readonly holdPaths: MutableSet<string>;
  /** Held calls error instead of passing (skip leaves no done-keys). */
  failHeld: boolean;
  released: boolean;
  readonly gate: Promise<void>;
  readonly release: () => void;
  readonly calls: MutableArray<string>;
}

export const holdControl = (): StubControl => {
  const gate = Promise.withResolvers<undefined>();
  const release = (): void => {
    gate.resolve(undefined);
  };
  return {
    failPaths: createMutableSet<string>(),
    holdPaths: createMutableSet<string>(),
    failHeld: false,
    released: false,
    gate: gate.promise,
    release,
    calls: createMutableArray<string>(),
  };
};

const errorResult = { status: "error", code: "flaky" } as const;

const okResult = { status: "ok", findings: [] } as const;

const aborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });

export const stubBuilders =
  (controls: Readonly<Record<string, StubControl>>): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1`,
      scan: (call: { item: { path: string }; signal: AbortSignal }) => {
        const control = controls[id];
        control?.calls.push(call.item.path);
        if (control?.failPaths.has(call.item.path) === true) {
          control.failPaths.delete(call.item.path);
          return Promise.resolve(errorResult);
        }
        if (control?.holdPaths.has(call.item.path) === true && !control.released) {
          const fail = control.failHeld;
          return Promise.race([
            control.gate.then(() => (fail ? errorResult : okResult)),
            aborted(call.signal).then(() => errorResult),
          ]);
        }
        return Promise.resolve(okResult);
      },
    })),
    close: () => Promise.resolve(),
  });

export const preflightDeps = {
  exec: (): Promise<{ readonly ok: true }> => Promise.resolve({ ok: true as const }),
  probeUrl: (): Promise<{ readonly ok: boolean }> => Promise.resolve({ ok: true }),
  exists: (): Promise<boolean> => Promise.resolve(true),
};

export const env = (over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  AGW_BASE_URL: "https://agw.example.invalid/v1",
  AGW_API_KEY: "sentinel-agw-key",
  AGW_USER_ID: "sentinel-agw-user",
  LLM_API_KEY: "sentinel-pi-key",
  ...over,
});

export interface Harness {
  readonly repo: string;
  readonly store: ReturnType<typeof openHistory>;
  readonly manager: ReturnType<typeof createUiRunManager>;
  readonly port: number;
}

export const post = (
  ...[port, path, body, headers = AUTH_HEADERS]: [
    port: number,
    path: string,
    body: unknown,
    headers?: Record<string, string>,
  ]
): Promise<Response> =>
  fetch(`http://127.0.0.1:${String(port)}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

export const get = (port: number, path: string): Promise<Response> =>
  fetch(`http://127.0.0.1:${String(port)}${path}`, {
    headers: { "x-codescan-token": TOKEN },
  });

export const waitFor = async (what: string, check: () => boolean): Promise<void> => {
  const deadline = Date.now() + SCAN_TIMEOUT_MS;
  const poll = async (): Promise<void> => {
    if (check()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    await poll();
  };
  await poll();
};

export const waitForTerminal = async (store: Harness["store"], scanId: string): Promise<void> =>
  waitFor(`scan ${scanId} terminal`, () => store.getScan(scanId)?.finishedAt !== undefined);

export const waitForStreamRun = async (
  store: Harness["store"],
  scanId: string,
  streamKey: string,
): Promise<void> =>
  waitFor(`stream run ${streamKey} finished`, () =>
    store
      .scanRuns(scanId)
      .some(
        (run) => run.kind === "stream" && run.streamKey === streamKey && run.status !== "running",
      ),
  );

export const agwKeys = (store: Harness["store"], scanId: string): string[] =>
  [...store.completedKeys(scanId)].filter((key) => key.endsWith("|agw"));

interface SplitStep0001Context {
  readonly manager: import("../../resume/run-manager.js").UiRunManager;
  readonly root: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly repo: string;
}

export async function splitStep0001(splitContext: SplitStep0001Context): Promise<Harness> {
  const { manager, root, store, repo } = splitContext;
  managers.push(manager);
  const staticDir = join(root, "ui-dist");
  await mkdir(staticDir, { recursive: true });
  await writeFile(join(staticDir, "index.html"), "<!doctype html>");
  const handle = await createUiServer({
    store: uiReadStoreFrom(store),
    runManager: manager,
    staticDir,
    token: TOKEN,
    port: 0,
  });
  handles.push(handle);
  return { repo, store, manager, port: handle.port };
}

interface SplitStep0002Context {
  readonly slow: StubControl;
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly port: number;
}

export async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { slow, store, id, port } = splitContext;
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.status).toBe("completed");
  expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
  expect(agwKeys(store, id)).toEqual([]);
  expect([...store.completedKeys(id)].some((key) => key.endsWith("|oss"))).toBe(true);
  store.files(id).forEach((file) => {
    {
      expect(file.streams.get("agw")).toBe("skipped");
      expect(file.streams.get("oss")).toBe("checked");
    }
  });
  const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
  expect(detail.gates?.agw?.state).toBe("awaiting-finish");
  expect(detail.gates?.oss?.state).toBe("ok");
}

export interface SplitStep0004Context {
  readonly slowB: StubControl;
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly port: number;
}

interface SplitStep0005Context {
  readonly malformed: Response;
  readonly port: number;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
}

export async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { malformed, port, repo, store } = splitContext;
  expect(malformed.status).toBe(422);
  const second = await post(port, "/api/scans", {
    targetDir: repo,
    streams: ["oss"],
  });
  const running = (await second.json()) as { id: string };
  const retryBusy = await post(port, `/api/scans/${running.id}/streams/oss/retry`, {});
  expect(retryBusy.status).toBe(409);
  const foreign = await post(
    port,
    `/api/scans/${running.id}/streams/oss/skip`,
    {},
    { ...AUTH_HEADERS, origin: "http://evil.test" },
  );
  expect(foreign.status).toBe(403);
  await waitForTerminal(store, running.id);
}

export interface SplitStep0006Context {
  readonly started: Response;
  readonly slowA: StubControl;
  readonly port: number;
  readonly slowB: StubControl;
  readonly store: import("@codescan/history").HistoryStore;
}

interface SplitStep0007Context {
  readonly readChunks: () => Promise<void>;
  readonly reader: import("node:stream/web").ReadableStreamDefaultReader<unknown>;
  readonly text: import("../../../scan-command/state-cell.js").StateCell<string>;
  readonly slow: StubControl;
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
}

export async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { readChunks, reader, text, slow, store, id } = splitContext;
  await readChunks();
  await reader.cancel();
  const line = text
    .get()
    .split("\n")
    .find((entry) => entry.startsWith("data: "));
  expect(line).toBeDefined();
  const data = JSON.parse(String(line).slice("data: ".length)) as ProgressDto;
  expect(data.gates?.agw?.state).toBe("running");
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
}

interface SplitStep0009Context {
  readonly port: number;
  readonly repo: string;
  readonly slow: StubControl;
  readonly store: import("@codescan/history").HistoryStore;
}

export async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { port, repo, slow, store } = splitContext;
  const started = await post(port, "/api/scans", {
    targetDir: repo,
    streams: ["agw", "oss"],
  });
  expect(started.status).toBe(201);
  const { id } = (await started.json()) as { id: string };
  await waitFor("agw held on b.ts", () => slow.calls.includes("b.ts"));
  await waitFor("a.ts landed", () => store.consolidatedFiles(id).length > 0);
  const skipped = await post(port, `/api/scans/${id}/streams/agw/skip`, {});
  expect(skipped.status).toBe(200);
  expect(await skipped.json()).toEqual({ skipped: "agw" });
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.status).toBe("completed");
  expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
}

interface SplitStep0012Context {
  readonly slow: StubControl;
  readonly manager: import("../../resume/run-manager.js").UiRunManager;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly repo: string;
}

export async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { slow, manager, id, store, repo } = splitContext;
  await waitFor("both agw calls held", () => slow.calls.length >= 2);
  await manager.skipStream(id, "agw");
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
  const callsBefore = slow.calls.length;
  await manager.start({
    targetDir: repo,
    streams: ["agw", "oss"] as DetectorId[],
    resumeFrom: id,
  });
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
  expect(slow.calls).toHaveLength(callsBefore);
  expect(agwKeys(store, id)).toEqual([]);
}

export interface SplitStep0013Context {
  readonly progress: Response;
  readonly slow: StubControl;
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
}

export interface SplitStep0015Context {
  readonly started: Response;
  readonly store: import("@codescan/history").HistoryStore;
  readonly port: number;
  readonly repo: string;
}
