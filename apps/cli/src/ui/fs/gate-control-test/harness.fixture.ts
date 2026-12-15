import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";

import type { BuiltDetectors, DetectorsInput } from "../../../stream-activity/wire-detectors.js";
import { setField } from "../../../test-utils/async-fixture/mutable-fixture.js";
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

export const AUTH_HEADERS = {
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

export const holdEveryFileWithFailure = (control: StubControl): void => {
  control.holdPaths.add("a.ts");
  control.holdPaths.add("b.ts");
  setField(control, "failHeld", true);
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

const startUiServer = async (
  root: string,
  manager: ReturnType<typeof createUiRunManager>,
  store: ReturnType<typeof openHistory>,
): Promise<number> => {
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
  return handle.port;
};

export const harness = async (
  controls: Readonly<Record<string, StubControl>>,
  managerEnv: NodeJS.ProcessEnv = {},
): Promise<Harness> => {
  const root = mkdtempSync(join(tmpdir(), "code-scanner-gates-"));
  roots.push(root);
  const repo = await makeRepo(root);
  const dbPath = join(root, "history.db");
  const store = openHistory(dbPath);
  stores.push(store);
  const manager = createUiRunManager({
    store,
    historyPath: dbPath,
    env: { ...env(), ...managerEnv },
    preflightDeps,
    buildDetectors: stubBuilders(controls),
  });
  managers.push(manager);
  const port = await startUiServer(root, manager, store);
  return { repo, store, manager, port };
};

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
