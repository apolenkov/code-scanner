import { mkdirSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "vitest";

import type { ApiScanDetail } from "../../cache-warning/dto.js";
import { uiReadStoreFrom } from "../../read/read.js";
import { createUiRunManager } from "../../resume/run-manager.js";
import { createUiServer } from "../../scan-deps/server.js";
import type {
  SplitArray0001Type,
  SplitArray0002Type,
  SplitObject0001Type,
  SplitObject0002Type,
  SplitStep0002Context,
  SplitStep0004Context,
  SplitStep0006Context,
  SplitStep0007Context,
  SplitStep0008Context,
  SplitStep0009Context,
  SplitStep0010Context,
  SplitStep0011Context,
  SplitStep0012Context,
  SplitStep0013Context,
  SplitStep0014Context,
  SplitStep0015Context,
  SplitStep0016Context,
  SplitStep0017Context,
  SplitStep0018Context,
  SplitStep0019Context,
  SplitStep0020Context,
  SplitStep0021Context,
  SplitStep0022Context,
  SplitStep0023Context,
  SplitStep0024Context,
} from "./helper-1.fixture.js";
import {
  AUTH_HEADERS,
  get,
  git,
  handles,
  splitStep0003,
  staticDir,
  TOKEN,
  waitForTerminal,
} from "./helper-1.fixture.js";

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

const post = (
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

async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { store, manager, root, path, requestBody, repo, code } = splitContext;
  const handle = await createUiServer({
    store: uiReadStoreFrom(store),
    runManager: manager,
    staticDir: await staticDir(root),
    token: TOKEN,
    port: 0,
  });
  handles.push(handle);
  const res = await post(handle.port, path, requestBody(repo));
  expect(res.status).toBe(422);
  const body = (await res.json()) as {
    error: { code: string; message: string };
  };
  expect(body.error.code).toBe(code);
  expect(body.error.message).toContain("ADR 0009");
  expect(store.getScan("old-scan")?.status).toBe("completed");
}

async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  store.finishScan("old-scan", "completed", { counts: { files: 0 } }, 2000);
  const manager = createUiRunManager({
    store,
    historyPath: dbPath,
    env: { PATH: process.env.PATH ?? "" },
  });
  await splitStep0002({ store, manager, root, path, requestBody, repo, code });
}

async function splitStep0005(port: number, id: string, root: string): Promise<void> {
  const findings = await get(port, `/api/scans/${id}/findings`).then(
    (res) => res.json() as Promise<{ items: unknown[]; total: number }>,
  );
  expect(findings.total).toBeGreaterThanOrEqual(1);
  const personName = findings.items.find((f) => (f as { kind: string }).kind === "person-name") as
    { excerpt: string; detectors: readonly string[] } | undefined;
  expect(personName).toBeDefined();
  expect(personName?.excerpt).not.toContain("мирно");
  expect(personName?.excerpt).toContain("…");
  const outDir = join(root, "exported-report");
  const exported = await post(port, `/api/scans/${id}/report`, {
    outDir,
  });
  expect(exported.status).toBe(201);
  await splitStep0003(exported, outDir);
}

async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0004({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { store, id, port, root } = splitContext;
  const runs = store.scanRuns(id);
  expect(runs.length).toBeGreaterThan(0);
  expect(runs.every((run) => run.status === "completed")).toBe(true);
  expect(store.manifest(id)?.length).toBe(2);
  const detail = await get(port, `/api/scans/${id}`).then(
    (res) => res.json() as Promise<ApiScanDetail>,
  );
  expect(detail).toMatchObject({
    id,
    status: "completed",
    streams: ["oss"],
    counts: { files: 2 },
  });
  expect(detail.counts.findings).toBeGreaterThanOrEqual(1);
  expect(detail.counts.flagged).toBeGreaterThanOrEqual(1);
  await splitStep0005(port, id, root);
}

async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0006({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { port, repo, store, root } = splitContext;
  const started = await post(port, "/api/scans", {
    targetDir: repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  expect(started.status).toBe(201);
  const { id } = (await started.json()) as { id: string };
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  const scan = await waitForTerminal(store, id);
  expect(scan.status).toBe("completed");
  expect(scan.targetDir).toBe(await realpath(repo));
  expect(scan.headSha).toMatch(/^[0-9a-f]{40,64}$/);
  expect(scan.streams).toEqual(["oss"]);
  expect(scan.request?.streams).toEqual(["oss"]);
  expect(scan.request?.ossTools).toEqual(["fio"]);
  await splitStep0007({ store, id, port, root });
}

async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0008({ store, dbPath, root, path, requestBody, repo, code });
}

export async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { handle, repo, store, root } = splitContext;
  handles.push(handle);
  const port = handle.port;
  const denied = await post(
    port,
    "/api/scans",
    { targetDir: repo, streams: ["oss"], ossTools: ["fio"] },
    { ...AUTH_HEADERS, "x-codescan-token": "wrong-token" },
  );
  expect(denied.status).toBe(403);
  const emptyList = await get(port, "/api/scans").then(
    (res) => res.json() as Promise<{ scans: unknown[]; total: number }>,
  );
  expect(emptyList.total).toBe(0);
  await splitStep0009({ port, repo, store, root });
}

async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0010({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0012({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0014(splitContext: SplitStep0014Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0013({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0014({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0016(splitContext: SplitStep0016Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0015({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0017(splitContext: SplitStep0017Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0016({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0018(splitContext: SplitStep0018Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0017({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0019(splitContext: SplitStep0019Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0018({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0020(splitContext: SplitStep0020Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0019({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0021(splitContext: SplitStep0021Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0020({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0022(splitContext: SplitStep0022Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0021({ store, dbPath, root, path, requestBody, repo, code });
}

async function splitStep0023(splitContext: SplitStep0023Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0022({ store, dbPath, root, path, requestBody, repo, code });
}

export async function splitStep0024(splitContext: SplitStep0024Context): Promise<void> {
  const { store, dbPath, root, path, requestBody, repo, code } = splitContext;
  await splitStep0023({ store, dbPath, root, path, requestBody, repo, code });
}

export function splitObject0001(streams: string[], piMode: string): SplitObject0001Type {
  return {
    total: 0,
    startedAt: 1000,
    request: {
      v: 1,
      streams,
      piMode: piMode as "full" | "triage",
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "domains",
        roster: "roster",
        customSpecs: "specs",
      },
      detectors: ["oss@0.1.0"],
    },
  };
}

export function splitArray0001(): SplitArray0001Type {
  return [
    {
      name: "laya",
      streams: ["oss", "laya"],
      piMode: "full",
      code: "laya-removed",
    },
    {
      name: "triage",
      streams: ["oss"],
      piMode: "triage",
      code: "triage-removed",
    },
  ];
}

function splitObject0002(): SplitObject0002Type {
  return {
    route: "resume",
    path: "/api/scans",
    body: (repo: string) => ({
      targetDir: repo,
      streams: ["oss"],
      ossTools: ["fio"],
      resumeFrom: "old-scan",
    }),
  };
}

export function splitArray0002(): SplitArray0002Type {
  return [
    {
      ...splitObject0002(),
    },
    {
      route: "add-stream",
      path: "/api/scans/old-scan/streams",
      body: () => ({ detectorId: "pi" }),
    },
  ];
}
