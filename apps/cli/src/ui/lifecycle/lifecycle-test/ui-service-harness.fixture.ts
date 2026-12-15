import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import { uiReadStoreFrom } from "../../read/read.js";
import { createUiRunManager } from "../../resume/run-manager.js";
import { createUiServer } from "../../scan-deps/server.js";
import { createMutableArray } from "../mutable-collections.js";

export const TOKEN = "lifecycle-test-token";

export const SCAN_TIMEOUT_MS = 60_000;

const POLL_MS = 50;

export const AUTH_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
  "x-codescan-token": TOKEN,
};

export const roots = createMutableArray<string>();

export const stores = createMutableArray<ReturnType<typeof openHistory>>();

export const handles = createMutableArray<Awaited<ReturnType<typeof createUiServer>>>();

export const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), "codescan-lifecycle-"));
  roots.push(root);
  return root;
};

// Absolute path, like ui-run-manager.fixture.ts — the sonar rule wants no
// PATH lookup for spawned commands.
const GIT_COMMAND = "/usr/bin/git";

export const git = (cwd: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, [...args], { cwd, stdio: "ignore" });
};

/** A real git repository whose tracked set contains one fio-detectable
 * Cyrillic name (SURNAME_INITIALS: a surname followed by two initials). */
export const makeRepo = (root: string): string => {
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "note.md"), "Документ подготовил Смирнов С. С. для ревью\n");
  writeFileSync(join(repo, "clean.ts"), "export const answer = 42;\n");
  git(repo, ["add", "."]);
  git(repo, [
    "-c",
    "user.email=lifecycle@test",
    "-c",
    "user.name=lifecycle",
    "commit",
    "-qm",
    "init",
  ]);
  return repo;
};

export const staticDir = async (root: string): Promise<string> => {
  const dir = join(root, "ui-dist");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), "<!doctype html><title>ui</title>");
  return dir;
};

export const openTestStore = (dbPath: string): HistoryStore => {
  const store = openHistory(dbPath);
  stores.push(store);
  return store;
};

export const prepareLifecycleWorkspace = (): {
  root: string;
  repo: string;
  dbPath: string;
} => {
  const root = makeRoot();
  const repo = makeRepo(root);
  return { root, repo, dbPath: join(root, "history.db") };
};

export interface LifecycleServiceOptions {
  readonly store: HistoryStore;
  readonly dbPath: string;
  readonly root: string;
}

export const startUiService = async ({
  store,
  dbPath,
  root,
}: LifecycleServiceOptions): Promise<number> => {
  // Same wiring as `code-scanner ui` in main.ts: one history path
  // shared by the read store and the central-run writer.
  const manager = createUiRunManager({
    store,
    historyPath: dbPath,
    env: { PATH: process.env.PATH ?? "" },
  });
  const handle = await createUiServer({
    store: uiReadStoreFrom(store),
    runManager: manager,
    staticDir: await staticDir(root),
    token: TOKEN,
    port: 0,
  });
  handles.push(handle);
  return handle.port;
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

/** The job runs detached after the 201 — poll the real store until the
 * central writer marks the scan terminal (finishedAt stamped). */
export const waitForTerminal = async (
  store: HistoryStore,
  scanId: string,
): Promise<NonNullable<ReturnType<HistoryStore["getScan"]>>> => {
  const deadlineAt = Date.now() + SCAN_TIMEOUT_MS;
  const poll = async (): Promise<NonNullable<ReturnType<HistoryStore["getScan"]>>> => {
    const scan = store.getScan(scanId);
    if (scan?.finishedAt !== undefined) {
      return scan;
    }
    if (Date.now() > deadlineAt) {
      throw new Error(
        `scan ${scanId} still ${scan?.status ?? "absent"} after ${String(SCAN_TIMEOUT_MS)}ms`,
      );
    }
    await new Promise((resolvePoll) => setTimeout(resolvePoll, POLL_MS));
    return poll();
  };
  return poll();
};

const expectExportedFilesExist = (outDir: string, files: readonly string[]): void => {
  files.forEach((file) => {
    expect(existsSync(join(outDir, file))).toBe(true);
  });
};

export const verifyExportedReport = async (exported: Response, outDir: string): Promise<void> => {
  const body = (await exported.json()) as {
    outDir: string;
    files: readonly string[];
  };
  expect(body.files).toEqual(
    expect.arrayContaining([
      "index.html",
      "findings.json",
      "summary.json",
      "remediation-plan.md",
      "fix-request.md",
      "findings.sarif",
      "findings.db",
    ]),
  );
  expectExportedFilesExist(outDir, body.files);
  const exportedFindings = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly { kind: string }[];
  };
  expect(exportedFindings.findings.some((row) => row.kind === "person-name")).toBe(true);
};
