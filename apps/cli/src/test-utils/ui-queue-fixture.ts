import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";

import { createUiRunManager } from "../ui/run-manager.js";
import type { UiRunManagerOptions } from "../ui/run-operations.js";

const createRepo = async (root: string): Promise<string> => {
  const repo = join(root, "repo");
  await mkdir(repo);
  await writeFile(join(repo, "source.ts"), "const safe = true;\n");
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: false } }),
  );
  for (const args of [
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
  ])
    execFileSync("/usr/bin/git", args, { cwd: repo });
  return realpath(repo);
};

export const queueFixture = async (
  options: Pick<UiRunManagerOptions, "preflightDeps"> = {},
) => {
  const root = await mkdtemp(join(tmpdir(), "codescan-queue-"));
  const repo = await createRepo(root);
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  const closed = { value: false };
  const closeStore = () => {
    if (!closed.value) {
      store.close();
      closed.value = true;
    }
  };
  const waiting: (() => void)[] = [];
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
    buildDetectors: () => ({
      detectors: [
        {
          id: "oss",
          version: "oss@test",
          scan: ({ signal }) =>
            new Promise((resolve) => {
              const finish = () =>
                resolve({ status: "ok" as const, findings: [] });
              waiting.push(finish);
              if (signal.aborted) finish();
              else signal.addEventListener("abort", finish, { once: true });
            }),
        },
      ],
      close: () => Promise.resolve(),
    }),
  };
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
    close: async () => {
      for (const finish of waiting) finish();
      await manager.shutdown();
      closeStore();
      await rm(root, { recursive: true, force: true });
    },
  };
};

export const queueRequest = async (
  url: string,
  path: string,
  body?: unknown,
) => {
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
