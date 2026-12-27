import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";

import type { BuiltDetectors, DetectorsInput } from "../../../detectors/wire-detectors.js";
import { TEST_PI_PROVIDER } from "../../../pi/provider.fixture.js";
import {
  createMutableArray,
  createMutableSet,
  type MutableArray,
  type MutableSet,
} from "../../../state/mutable-collections.js";
import { forEachSequential } from "../../../test-utils/scan/async-fixture.js";
import { setField } from "../../../test-utils/scan/mutable-fixture.js";
import { createUiHttpClient } from "../../../test-utils/ui/ui-http.fixture.js";
import { uiReadStoreFrom } from "../../read/read.js";
import { createUiRunManager } from "../../run-manager/run-manager.js";
import { createUiServer } from "../../server/server.js";

export const TOKEN = "gate-control-test-token";

export const SCAN_TIMEOUT_MS = 30_000;

const POLL_MS = 25;

const GIT_COMMAND = "/usr/bin/git";

const httpClient = createUiHttpClient(TOKEN);

export const AUTH_HEADERS = httpClient.authHeaders;
export const { get, post } = httpClient;

const roots = createMutableArray<string>();

const stores = createMutableArray<ReturnType<typeof openHistory>>();

const managers = createMutableArray<ReturnType<typeof createUiRunManager>>();

const handles = createMutableArray<Awaited<ReturnType<typeof createUiServer>>>();

export const closeHarness = async (): Promise<void> => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  await forEachSequential(managers.splice(0), async (manager) => {
    await manager.shutdown().catch(() => undefined);
  });
  stores.splice(0).forEach((store) => {
    store.close();
  });
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true, force: true });
  });
};

const git = (cwd: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, [...args], { cwd, stdio: "ignore" });
};

const makeRepo = async (root: string, extra: readonly string[] = []): Promise<string> => {
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  await writeFile(join(repo, "a.ts"), "export const a = 1;\n");
  await writeFile(join(repo, "b.ts"), "export const b = 2;\n");
  for (const path of extra) await writeFile(join(repo, path), `// ${path}\n`);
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
    else
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true },
      );
  });

interface BuildHooks {
  readonly extraPaths?: readonly string[];
  readonly version?: string;
  readonly close?: () => Promise<void>;
}
const stubBuilders =
  (
    controls: Readonly<Record<string, StubControl>>,
    hooks: BuildHooks,
  ): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id,
      version: hooks.version ?? `${id}@test-v1`,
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
    close: hooks.close ?? (() => Promise.resolve()),
  });

const preflightDeps = {
  exec: (): Promise<{ readonly ok: true }> => Promise.resolve({ ok: true as const }),
  probeUrl: (): Promise<{ readonly ok: boolean }> => Promise.resolve({ ok: true }),
  exists: (): Promise<boolean> => Promise.resolve(true),
};

const env = (over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  AGW_BASE_URL: "https://agw.example.invalid/v1",
  AGW_API_KEY: "sentinel-agw-key",
  AGW_USER_ID: "sentinel-agw-user",
  TEST_PI_API_KEY: "sentinel-pi-key",
  ...over,
});

export interface Harness {
  readonly dbPath: string;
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
  hooks: BuildHooks = {},
): Promise<Harness> => {
  const root = mkdtempSync(join(tmpdir(), "code-scanner-gates-"));
  roots.push(root);
  const repo = await makeRepo(root, hooks.extraPaths);
  const dbPath = join(root, "history.db");
  const store = openHistory(dbPath);
  stores.push(store);
  const configPath = join(root, "operator.json");
  await writeFile(configPath, JSON.stringify({ pi: TEST_PI_PROVIDER }));
  const manager = createUiRunManager({
    inputDeps: { configPath },
    store,
    historyPath: dbPath,
    env: { ...env(), ...managerEnv },
    preflightDeps,
    buildDetectors: stubBuilders(controls, hooks),
  });
  managers.push(manager);
  const port = await startUiServer(root, manager, store);
  return { repo, store, manager, port, dbPath };
};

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
