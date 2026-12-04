// Lifecycle integration: an authorized POST /api/scans rides the
// real stack — HTTP gate → RunManager.start → input resolution → real
// preflight → request fingerprint → central-history lease and ledger →
// runScan → history rows → report export. Nothing on the service path
// is faked: git probes and discovery run the real binary, detection is
// the real oss stream (fio-only — the worker pool and rules run in-repo,
// no gitleaks/agw/pi/laya binary or service needed). The only stub is
// the viewer HTML template — a static asset, mocked the same way
// ui-export.test.ts does; the real build product is a separate
// prerequisite (`pnpm --filter @codescan/viewer build`) verified outside
// this suite.

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ApiScanDetail } from "./ui-dto.js";
import { uiReadStoreFrom } from "./ui-read.js";
import { createUiRunManager } from "./ui-run-manager.js";
import { createUiServer } from "./ui-server.js";

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<html><body>__REPORT_JSON__</body></html>"),
}));

const TOKEN = "lifecycle-test-token";
const SCAN_TIMEOUT_MS = 60_000;
const POLL_MS = 50;

const AUTH_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
  "x-codescan-token": TOKEN,
};

const roots: string[] = [];
const stores: ReturnType<typeof openHistory>[] = [];
const handles: Awaited<ReturnType<typeof createUiServer>>[] = [];

const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), "codescan-lifecycle-"));
  roots.push(root);
  return root;
};

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

// Absolute path, like ui-run-manager.test.ts — the sonar rule wants no
// PATH lookup for spawned commands.
const GIT_COMMAND = "/usr/bin/git";

const git = (cwd: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, [...args], { cwd, stdio: "ignore" });
};

/** A real git repository whose tracked set contains one fio-detectable
 * Cyrillic name (SURNAME_INITIALS: "Фамилия И. О."). */
const makeRepo = (root: string): string => {
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q"]);
  writeFileSync(
    join(repo, "note.md"),
    "Документ подготовил Смирнов С. С. для ревью\n",
  );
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

const staticDir = async (root: string): Promise<string> => {
  const dir = join(root, "ui-dist");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), "<!doctype html><title>ui</title>");
  return dir;
};

const post = (
  port: number,
  path: string,
  body: unknown,
  headers: Record<string, string> = AUTH_HEADERS,
): Promise<Response> =>
  fetch(`http://127.0.0.1:${String(port)}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

const get = (port: number, path: string): Promise<Response> =>
  fetch(`http://127.0.0.1:${String(port)}${path}`, {
    headers: { "x-codescan-token": TOKEN },
  });

/** The job runs detached after the 201 — poll the real store until the
 * central writer marks the scan terminal (finishedAt stamped). */
const waitForTerminal = async (
  store: ReturnType<typeof openHistory>,
  scanId: string,
) => {
  const deadlineAt = Date.now() + SCAN_TIMEOUT_MS;
  for (;;) {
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
  }
};

describe("authorized POST /api/scans — full lifecycle", () => {
  it(
    "runs the real service path to history and exports the report",
    async () => {
      const root = makeRoot();
      const repo = makeRepo(root);
      const dbPath = join(root, "history.db");
      const store = openHistory(dbPath);
      stores.push(store);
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
      const port = handle.port;

      // The gate rejects a wrong token before any handler side effects.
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
      // The request snapshot persisted the non-secret input for resume.
      expect(scan.request?.streams).toEqual(["oss"]);
      expect(scan.request?.ossTools).toEqual(["fio"]);

      // The ledger recorded the scan run with a finished status.
      const runs = store.scanRuns(id);
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((run) => run.status === "completed")).toBe(true);

      // Tracked manifest rows landed during the read phase.
      expect(store.manifest(id)?.length).toBe(2);

      // API detail reports the real counts over the consolidated view.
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

      // The finding is real — person-name from the fio engine — and the
      // excerpt reached history already masked (reveal not requested).
      const findings = await get(port, `/api/scans/${id}/findings`).then(
        (res) => res.json() as Promise<{ items: unknown[]; total: number }>,
      );
      expect(findings.total).toBeGreaterThanOrEqual(1);
      const personName = findings.items.find(
        (f) => (f as { kind: string }).kind === "person-name",
      ) as { excerpt: string; detectors: readonly string[] } | undefined;
      expect(personName).toBeDefined();
      expect(personName?.excerpt).not.toContain("мирно");
      expect(personName?.excerpt).toContain("…");

      // Report export runs the real portable-history + writer pipeline
      // into an operator-named destination.
      const outDir = join(root, "exported-report");
      const exported = await post(port, `/api/scans/${id}/report`, {
        outDir,
      });
      expect(exported.status).toBe(201);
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
      for (const file of body.files) {
        expect(existsSync(join(outDir, file))).toBe(true);
      }
      const exportedFindings = JSON.parse(
        await readFile(join(outDir, "findings.json"), "utf8"),
      ) as { findings: readonly { kind: string }[] };
      expect(
        exportedFindings.findings.some((row) => row.kind === "person-name"),
      ).toBe(true);
    },
    SCAN_TIMEOUT_MS + 30_000,
  );
});

describe("resume and add-stream of scans from removed features", () => {
  const legacyScans = [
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
  const routes = [
    {
      route: "resume",
      path: "/api/scans",
      body: (repo: string) => ({
        targetDir: repo,
        streams: ["oss"],
        ossTools: ["fio"],
        resumeFrom: "old-scan",
      }),
    },
    {
      route: "add-stream",
      path: "/api/scans/old-scan/streams",
      body: () => ({ detectorId: "pi" }),
    },
  ];
  it.each(
    legacyScans.flatMap((scan) =>
      routes.map((route) => ({ ...scan, ...route })),
    ),
  )(
    "$route answers 422 $code for a saved $name scan, not the generic preflight error",
    async ({ streams, piMode, code, path, body: requestBody }) => {
      const root = makeRoot();
      const repo = makeRepo(root);
      const dbPath = join(root, "history.db");
      const store = openHistory(dbPath);
      stores.push(store);
      store.openScan({
        id: "old-scan",
        targetDir: repo,
        streams,
        configHash: "legacy-config",
        reveal: false,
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
      });
      store.finishScan("old-scan", "completed", { counts: { files: 0 } }, 2000);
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

      const res = await post(handle.port, path, requestBody(repo));

      expect(res.status).toBe(422);
      const body = (await res.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe(code);
      expect(body.error.message).toContain("ADR 0009");
      // The scan stays readable and untouched.
      expect(store.getScan("old-scan")?.status).toBe("completed");
    },
  );
});
