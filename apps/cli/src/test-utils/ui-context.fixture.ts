import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";

import { resetContextEndpointState } from "../ui/context.js";
import { uiReadStoreFrom } from "../ui/read.js";
import { createUiServer } from "../ui/server.js";

type UiServerHandle = Awaited<ReturnType<typeof createUiServer>>;

type UiServerOptions = Parameters<typeof createUiServer>[0];

export const TOKEN = "context-test-token";

// Absolute path, like ui-run-manager.fixture.ts — no PATH lookup.
const GIT_COMMAND = "/usr/bin/git";

export const MARKER = "CONTEXT-NEEDLE-zx9q7w";

export const AUTH_HEADERS = {
  "x-codescan-token": TOKEN,
  "x-codescan-request": "1",
};

export const roots: string[] = [];

const stores: HistoryStore[] = [];

const handles: UiServerHandle[] = [];

export const resetFixtures = () => {
  resetContextEndpointState();
};

export const cleanupFixtures = async () => {
  for (const handle of handles.splice(0)) {
    await handle.close();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
};

export const git = (cwd: string, args: readonly string[]): string =>
  execFileSync(GIT_COMMAND, [...args], { cwd, encoding: "utf8" });

export const shaOf = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

export const makeRepo = async (
  files: Readonly<Record<string, string | Buffer>>,
): Promise<{ readonly root: string; readonly repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-"));
  roots.push(root);
  const repo = join(root, "repo");
  await git(root, ["init", "--quiet", "repo"]);
  git(repo, ["config", "user.email", "context@test.invalid"]);
  git(repo, ["config", "user.name", "Context"]);
  for (const [path, content] of Object.entries(files)) {
    await writeFile(join(repo, path), content);
  }
  git(repo, ["add", ...Object.keys(files)]);
  git(repo, ["commit", "--quiet", "-m", "fixture"]);
  return { root, repo };
};

interface SeedSpec {
  readonly id?: string;
  readonly repo: string;
  readonly headSha?: string | null;
  readonly files: Readonly<Record<string, string | Buffer>>;
  /** sha256 overrides per path (default: hash of the decoded text). */
  readonly shaOverride?: Readonly<Record<string, string>>;
  readonly modes?: Readonly<Record<string, number>>;
}

export const seedStore = (spec: SeedSpec): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  const id = spec.id ?? "scan-1";
  const headSha =
    spec.headSha === undefined
      ? git(spec.repo, ["rev-parse", "HEAD"]).trim()
      : spec.headSha;
  store.openScan({
    id,
    targetDir: spec.repo,
    streams: ["agw"],
    configHash: "cfg-1",
    reveal: false,
    total: 1,
    startedAt: 1000,
    ...(headSha === null ? {} : { headSha }),
  });
  store.recordManifest(
    id,
    Object.keys(spec.files).map((path) => ({
      path,
      mode: spec.modes?.[path] ?? 0o10_0644,
    })),
  );
  store.recordManifestHashes(
    id,
    Object.keys(spec.files).map((path) => ({
      path,
      sha256: spec.shaOverride?.[path] ?? shaOf(String(spec.files[path] ?? "")),
    })),
  );
  return store;
};

const staticDir = async (root: string): Promise<string> => {
  const dir = join(root, "ui-dist");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), "<!doctype html><title>ui</title>");
  return dir;
};

export const serve = async (
  store: HistoryStore,
  options: Partial<UiServerOptions> = {},
): Promise<UiServerHandle> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-dist-"));
  roots.push(root);
  const handle = await createUiServer({
    store: uiReadStoreFrom(store),
    staticDir: await staticDir(root),
    port: 0,
    token: TOKEN,
    ...options,
  });
  handles.push(handle);
  return handle;
};

const contextUrl = (
  port: number,
  scanId: string,
  params: Readonly<Record<string, string>>,
): string => {
  const url = new URL(
    `http://127.0.0.1:${String(port)}/api/scans/${scanId}/context`,
  );
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
};

export const getContext = (
  port: number,
  scanId: string,
  params: Readonly<Record<string, string>>,
  headers: Record<string, string> = AUTH_HEADERS,
): Promise<Response> => fetch(contextUrl(port, scanId, params), { headers });

export const errorCode = async (res: Response): Promise<string> =>
  ((await res.clone().json()) as { error: { code: string } }).error.code;

export const tenLines = (): string =>
  `${Array.from({ length: 10 }, (_, index) =>
    "line ".concat(String(index + 1)),
  ).join("\n")}\n`;
