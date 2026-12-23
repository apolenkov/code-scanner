import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorResult } from "@codescan/core";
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

const pendingScanResult = (
  resolve: (value: DetectorResult | PromiseLike<DetectorResult>) => void,
  waiting: MutableArray<() => void>,
  signal: AbortSignal,
): void => {
  const finish = () => {
    resolve({ status: "ok" as const, findings: [] });
  };
  waiting.push(finish);
  if (signal.aborted) finish();
  else signal.addEventListener("abort", finish, { once: true });
};

const buildWaitingDetectors = (
  waiting: MutableArray<() => void>,
): Pick<UiRunManagerOptions, "buildDetectors"> => ({
  buildDetectors: () => ({
    detectors: [
      {
        id: "oss",
        version: "oss@test",
        scan: ({ signal }) =>
          new Promise((resolve) => {
            pendingScanResult(resolve, waiting, signal);
          }),
      },
    ],
    close: () => Promise.resolve(),
  }),
});

interface QueueStore {
  readonly historyPath: string;
  readonly store: ReturnType<typeof openHistory>;
  readonly closeStore: () => void;
}

const openQueueStore = (root: string): QueueStore => {
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  const closed = { value: false };
  const closeStore = () => {
    if (!closed.value) {
      store.close();
      setField(closed, "value", true);
    }
  };
  return { historyPath, store, closeStore };
};

interface ManagerOptionsInput {
  readonly store: ReturnType<typeof openHistory>;
  readonly historyPath: string;
  readonly waiting: MutableArray<() => void>;
  readonly options: Pick<UiRunManagerOptions, "preflightDeps">;
}

const buildManagerOptions = (input: ManagerOptionsInput): UiRunManagerOptions => ({
  store: input.store,
  historyPath: input.historyPath,
  env: {},
  pollIntervalMs: 25,
  preflightDeps: {
    exec: () => Promise.resolve({ ok: true }),
    exists: () => Promise.resolve(true),
    ...input.options.preflightDeps,
  },
  ...buildWaitingDetectors(input.waiting),
});

interface QueueFixtureResources {
  readonly root: string;
  readonly waiting: MutableArray<() => void>;
  readonly manager: ReturnType<typeof createUiRunManager>;
  readonly closeStore: () => void;
}

const closeQueueFixture = async (resources: QueueFixtureResources): Promise<void> => {
  resources.waiting.forEach((finish) => {
    finish();
  });
  await resources.manager.shutdown();
  resources.closeStore();
  await rm(resources.root, { recursive: true, force: true });
};

export const queueFixture = async (
  options: Pick<UiRunManagerOptions, "preflightDeps"> = {},
): Promise<QueueFixture> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-queue-"));
  const repo = await createRepo(root);
  const { historyPath, store, closeStore } = openQueueStore(root);
  const waiting = createMutableArray<() => void>();
  const managerOptions = buildManagerOptions({ store, historyPath, waiting, options });
  const manager = createUiRunManager(managerOptions);
  return {
    root,
    repo,
    store,
    historyPath,
    manager,
    managerOptions,
    closeStore,
    waiting,
    close: () => closeQueueFixture({ root, waiting, manager, closeStore }),
  };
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
