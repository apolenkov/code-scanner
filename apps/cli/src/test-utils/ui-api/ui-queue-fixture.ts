import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";

import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { createUiRunManager } from "../../ui/resume/run-manager.js";
import type { UiRunManagerOptions } from "../../ui/resume/run-operations.js";
import { setField } from "../async-fixture/mutable-fixture.js";

const createRepo = async (root: string): Promise<string> => {
  const repo = join(root, "repo");
  await mkdir(repo);
  await writeFile(join(repo, "source.ts"), "const safe = true;\n");
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: false } }),
  );
  [
    ["init", "--quiet"],
    ["add", "source.ts"],
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "fixture",
    ],
  ].forEach((args) => {
    execFileSync("/usr/bin/git", args, { cwd: repo });
  });
  return realpath(repo);
};

export interface QueueFixture {
  readonly root: string;
  readonly repo: string;
  readonly store: ReturnType<typeof openHistory>;
  readonly historyPath: string;
  readonly manager: ReturnType<typeof createUiRunManager>;
  readonly managerOptions: UiRunManagerOptions;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
  readonly close: () => Promise<void>;
}

export const queueFixture = async (
  options: Pick<UiRunManagerOptions, "preflightDeps"> = {},
): Promise<QueueFixture> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-queue-"));
  const repo = await createRepo(root);
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  const closed = { value: false };
  const closeStore = () => {
    if (!closed.value) {
      splitStep0004(store, closed);
    }
  };
  const waiting = createMutableArray<() => void>();
  const managerOptions: UiRunManagerOptions = {
    store,
    historyPath,
    env: {},
    pollIntervalMs: 25,
    preflightDeps: {
      exec: () => Promise.resolve({ ok: true }),
      exists: () => Promise.resolve(true),
      ...options.preflightDeps,
    },
    ...splitObject0001(waiting),
  };
  return splitStep0018({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
};

export const queueRequest = async (
  url: string,
  path: string,
  body?: unknown,
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const response = await fetch(
    `${url}${path}`,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-codescan-request": "1",
          },
          body: JSON.stringify(body),
        },
  );
  const bodyResult: unknown = await response.json();
  return { status: response.status, body: bodyResult };
};

interface SplitStep0001Context {
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly manager: import("../../ui/resume/run-manager.js").UiRunManager;
  readonly managerOptions: UiRunManagerOptions;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0001(splitContext: SplitStep0001Context): QueueFixture {
  const { root, repo, store, historyPath, manager, managerOptions, closeStore, waiting } =
    splitContext;
  return {
    root,
    repo,
    store,
    historyPath,
    manager,
    managerOptions,
    closeStore,
    waiting,
    close: async () => {
      waiting.forEach((finish) => {
        finish();
      });
      await manager.shutdown();
      closeStore();
      await rm(root, { recursive: true, force: true });
    },
  };
}

function splitStep0002(
  resolve: (
    value:
      | import("@codescan/core").DetectorResult
      | PromiseLike<import("@codescan/core").DetectorResult>,
  ) => void,
  waiting: MutableArray<() => void>,
  signal: AbortSignal,
): void {
  const finish = () => resolve({ status: "ok" as const, findings: [] });
  waiting.push(finish);
  if (signal.aborted) finish();
  else signal.addEventListener("abort", finish, { once: true });
}

interface SplitStep0003Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0003(splitContext: SplitStep0003Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  const manager = createUiRunManager(managerOptions);
  return splitStep0001({
    root,
    repo,
    store,
    historyPath,
    manager,
    managerOptions,
    closeStore,
    waiting,
  });
}

function splitStep0004(store: HistoryStore, closed: { value: boolean }): void {
  store.close();
  setField(closed, "value", true);
}

interface SplitStep0005Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0005(splitContext: SplitStep0005Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0003({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0006Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0006(splitContext: SplitStep0006Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0005({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0007Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0007(splitContext: SplitStep0007Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0006({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0008Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0008(splitContext: SplitStep0008Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0007({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0009Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0009(splitContext: SplitStep0009Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0008({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0010Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0010(splitContext: SplitStep0010Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0009({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0011Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0011(splitContext: SplitStep0011Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0010({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0012Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0012(splitContext: SplitStep0012Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0011({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0013Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0013(splitContext: SplitStep0013Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0012({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0014Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0014(splitContext: SplitStep0014Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0013({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0015Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0015(splitContext: SplitStep0015Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0014({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0016Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0016(splitContext: SplitStep0016Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0015({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0017Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0017(splitContext: SplitStep0017Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0016({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

interface SplitStep0018Context {
  readonly managerOptions: UiRunManagerOptions;
  readonly root: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly historyPath: string;
  readonly closeStore: () => void;
  readonly waiting: MutableArray<() => void>;
}
function splitStep0018(splitContext: SplitStep0018Context): QueueFixture {
  const { managerOptions, root, repo, store, historyPath, closeStore, waiting } = splitContext;
  return splitStep0017({ managerOptions, root, repo, store, historyPath, closeStore, waiting });
}

type SplitObject0001Type = Pick<UiRunManagerOptions, "buildDetectors">;
function splitObject0001(waiting: MutableArray<() => void>): SplitObject0001Type {
  return {
    buildDetectors: () => ({
      detectors: [
        {
          id: "oss",
          version: "oss@test",
          scan: ({ signal }) =>
            new Promise((resolve) => {
              splitStep0002(resolve, waiting, signal);
            }),
        },
      ],
      close: () => Promise.resolve(),
    }),
  };
}
