// Gate control integration: skip, tail retry and finish-skipped ride the
// real stack — HTTP routes → RunManager → stub detectors → central
// history. Stub streams stand in for agw/oss (preflight stubbed, builders
// injected); git discovery and the history writer are real.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorId } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ApiScanDetail, ProgressDto } from "./ui-dto.js";
import { uiReadStoreFrom } from "./ui-read.js";
import { createUiRunManager } from "./ui-run-manager.js";
import { createUiServer } from "./ui-server.js";
import type { BuiltDetectors, DetectorsInput } from "./wire-detectors.js";

// The oss pool defaults to min(cores-1, 4): one worker on a 2-core CI runner,
// so a test that holds two oss files at once would wait forever. Pin it to 4.
vi.mock("@codescan/detectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@codescan/detectors")>()),
  defaultWorkerCount: () => 4,
}));

const TOKEN = "gate-control-test-token";
const SCAN_TIMEOUT_MS = 30_000;
const POLL_MS = 25;
const GIT_COMMAND = "/usr/bin/git";

const AUTH_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
  "x-codescan-token": TOKEN,
};

const roots: string[] = [];
const stores: ReturnType<typeof openHistory>[] = [];
const managers: ReturnType<typeof createUiRunManager>[] = [];
const handles: Awaited<ReturnType<typeof createUiServer>>[] = [];

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close();
  }
  for (const manager of managers.splice(0)) {
    await manager.shutdown().catch(() => undefined);
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const git = (cwd: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, [...args], { cwd, stdio: "ignore" });
};

const makeRepo = async (root: string): Promise<string> => {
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

interface StubControl {
  /** Paths the stream errors on (once each, then succeeds). */
  readonly failPaths: Set<string>;
  /** Paths held until release (files land only per completed group). */
  readonly holdPaths: Set<string>;
  /** Held calls error instead of passing (skip leaves no done-keys). */
  failHeld: boolean;
  released: boolean;
  readonly gate: Promise<void>;
  readonly release: () => void;
  readonly calls: string[];
}

const holdControl = (): StubControl => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    failPaths: new Set(),
    holdPaths: new Set(),
    failHeld: false,
    released: false,
    gate,
    release,
    calls: [],
  };
};

const errorResult = { status: "error", code: "flaky" } as const;
const okResult = { status: "ok", findings: [] } as const;

const aborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });

const stubBuilders =
  (
    controls: Readonly<Record<string, StubControl>>,
  ): ((input: DetectorsInput) => BuiltDetectors) =>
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
        if (
          control?.holdPaths.has(call.item.path) === true &&
          !control.released
        ) {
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

const preflightDeps = {
  exec: () => Promise.resolve({ ok: true as const }),
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
};

const env = (over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  AGW_BASE_URL: "https://agw.example.invalid/v1",
  AGW_API_KEY: "sentinel-agw-key",
  AGW_USER_ID: "sentinel-agw-user",
  LLM_API_KEY: "sentinel-pi-key",
  ...over,
});

interface Harness {
  readonly repo: string;
  readonly store: ReturnType<typeof openHistory>;
  readonly manager: ReturnType<typeof createUiRunManager>;
  readonly port: number;
}

const harness = async (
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

const waitFor = async (what: string, check: () => boolean): Promise<void> => {
  const deadline = Date.now() + SCAN_TIMEOUT_MS;
  for (;;) {
    if (check()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
};

const waitForTerminal = async (
  store: Harness["store"],
  scanId: string,
): Promise<void> =>
  waitFor(
    `scan ${scanId} terminal`,
    () => store.getScan(scanId)?.finishedAt !== undefined,
  );

const waitForStreamRun = async (
  store: Harness["store"],
  scanId: string,
  streamKey: string,
): Promise<void> =>
  waitFor(`stream run ${streamKey} finished`, () =>
    store
      .scanRuns(scanId)
      .some(
        (run) =>
          run.kind === "stream" &&
          run.streamKey === streamKey &&
          run.status !== "running",
      ),
  );

const agwKeys = (store: Harness["store"], scanId: string): string[] =>
  [...store.completedKeys(scanId)].filter((key) => key.endsWith("|agw"));

describe("gate control", () => {
  it(
    "skips one stream live while the other completes",
    async () => {
      const slow = holdControl();
      slow.holdPaths.add("a.ts");
      slow.holdPaths.add("b.ts");
      slow.failHeld = true;
      const fast = holdControl();
      const { repo, store, port } = await harness({ agw: slow, oss: fast });
      const started = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["agw", "oss"],
      });
      expect(started.status).toBe(201);
      const { id } = (await started.json()) as { id: string };
      await waitFor("both agw calls held", () => slow.calls.length >= 2);
      const skipped = await post(port, `/api/scans/${id}/streams/agw/skip`, {});
      expect(skipped.status).toBe(200);
      expect(await skipped.json()).toEqual({ skipped: "agw" });
      slow.released = true;
      slow.release();
      await waitForTerminal(store, id);
      expect(store.getScan(id)?.status).toBe("completed");
      expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
      expect(agwKeys(store, id)).toEqual([]);
      expect(
        [...store.completedKeys(id)].some((key) => key.endsWith("|oss")),
      ).toBe(true);
      for (const file of store.files(id)) {
        expect(file.streams.get("agw")).toBe("skipped");
        expect(file.streams.get("oss")).toBe("checked");
      }
      const detail = (await (
        await get(port, `/api/scans/${id}`)
      ).json()) as ApiScanDetail;
      expect(detail.gates?.agw?.state).toBe("awaiting-finish");
      expect(detail.gates?.oss?.state).toBe("ok");
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "skips a partially checked stream without 409",
    async () => {
      const slow = holdControl();
      slow.holdPaths.add("b.ts");
      const fast = holdControl();
      const { repo, store, port } = await harness({ agw: slow, oss: fast });
      const started = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["agw", "oss"],
      });
      expect(started.status).toBe(201);
      const { id } = (await started.json()) as { id: string };
      await waitFor("agw held on b.ts", () => slow.calls.includes("b.ts"));
      await waitFor(
        "a.ts landed",
        () => store.consolidatedFiles(id).length > 0,
      );
      const skipped = await post(port, `/api/scans/${id}/streams/agw/skip`, {});
      expect(skipped.status).toBe(200);
      expect(await skipped.json()).toEqual({ skipped: "agw" });
      slow.released = true;
      slow.release();
      await waitForTerminal(store, id);
      expect(store.getScan(id)?.status).toBe("completed");
      expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "ordinary resume keeps skipping the flagged stream",
    async () => {
      const slow = holdControl();
      slow.holdPaths.add("a.ts");
      slow.holdPaths.add("b.ts");
      slow.failHeld = true;
      const fast = holdControl();
      const { repo, store, manager } = await harness({ agw: slow, oss: fast });
      const { id } = await manager.start({
        targetDir: repo,
        streams: ["agw", "oss"] as DetectorId[],
      });
      await waitFor("both agw calls held", () => slow.calls.length >= 2);
      await manager.skipStream(id, "agw");
      slow.released = true;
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
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "retry re-runs only the tails",
    async () => {
      const flaky = holdControl();
      flaky.failPaths.add("b.ts");
      const steady = holdControl();
      const { repo, store, port } = await harness(
        { agw: flaky, oss: steady },
        { CODE_SCANNER_RETRY_ATTEMPTS: "0" },
      );
      const started = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["agw", "oss"],
      });
      expect(started.status).toBe(201);
      const { id } = (await started.json()) as { id: string };
      await waitForTerminal(store, id);
      expect(store.getScan(id)?.status).toBe("completed");
      const keysBefore = new Set(store.completedKeys(id));
      expect(agwKeys(store, id)).toHaveLength(1);
      const detail = (await (
        await get(port, `/api/scans/${id}`)
      ).json()) as ApiScanDetail;
      expect(detail.gates?.agw?.state).toBe("errors");
      const retry = await post(port, `/api/scans/${id}/streams/agw/retry`, {});
      expect(retry.status).toBe(202);
      const { jobId } = (await retry.json()) as { jobId: number };
      expect(typeof jobId).toBe("number");
      await waitForStreamRun(store, id, "agw");
      const keysAfter = store.completedKeys(id);
      const grown = [...keysAfter].filter((key) => !keysBefore.has(key));
      expect(grown.length).toBeGreaterThan(0);
      expect(grown.every((key) => key.endsWith("|agw"))).toBe(true);
      const retried = (await (
        await get(port, `/api/scans/${id}`)
      ).json()) as ApiScanDetail;
      expect(retried.gates?.agw?.state).toBe("ok");
      expect(
        store.files(id).every((file) => file.streams.get("agw") === "checked"),
      ).toBe(true);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "finish-skipped chains every skipped stream",
    async () => {
      const slowA = holdControl();
      slowA.holdPaths.add("a.ts");
      slowA.holdPaths.add("b.ts");
      slowA.failHeld = true;
      const slowB = holdControl();
      slowB.holdPaths.add("a.ts");
      slowB.holdPaths.add("b.ts");
      slowB.failHeld = true;
      const { repo, store, port } = await harness({
        agw: slowA,
        oss: slowB,
      });
      const started = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["agw", "oss"],
      });
      const { id } = (await started.json()) as { id: string };
      await waitFor("agw held", () => slowA.calls.length >= 2);
      expect(
        await post(port, `/api/scans/${id}/streams/agw/skip`, {}).then(
          (res) => res.status,
        ),
      ).toBe(200);
      await waitFor("oss held", () => slowB.calls.length >= 2);
      expect(
        await post(port, `/api/scans/${id}/streams/oss/skip`, {}).then(
          (res) => res.status,
        ),
      ).toBe(200);
      slowA.released = true;
      slowB.released = true;
      slowA.release();
      slowB.release();
      await waitForTerminal(store, id);
      expect(store.getScan(id)?.streamState).toEqual({
        skipped: ["agw", "oss"],
      });
      const finished = await post(port, `/api/scans/${id}/finish-skipped`, {});
      expect(finished.status).toBe(202);
      await waitForStreamRun(store, id, "agw");
      await waitForStreamRun(store, id, "oss");
      await waitFor(
        "flags cleared",
        () => store.getScan(id)?.streamState === undefined,
      );
      for (const file of store.files(id)) {
        expect(file.streams.get("agw")).toBe("checked");
        expect(file.streams.get("oss")).toBe("checked");
      }
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "rejects bad gate requests and foreign origins",
    async () => {
      const fast = holdControl();
      const { repo, store, port } = await harness({ oss: fast });
      const missing = await post(port, "/api/scans/nope/streams/oss/skip", {});
      expect(missing.status).toBe(404);
      const started = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["oss"],
      });
      const { id } = (await started.json()) as { id: string };
      await waitForTerminal(store, id);
      const skipDone = await post(
        port,
        `/api/scans/${id}/streams/oss/skip`,
        {},
      );
      expect(skipDone.status).toBe(409);
      expect(skipDone.headers.get("content-type")).toContain(
        "application/json",
      );
      const skipUnknown = await post(
        port,
        `/api/scans/${id}/streams/nope/skip`,
        {},
      );
      expect(skipUnknown.status).toBe(422);
      const retryUnknown = await post(
        port,
        `/api/scans/${id}/streams/nope/retry`,
        {},
      );
      expect(retryUnknown.status).toBe(422);
      const retryClean = await post(
        port,
        `/api/scans/${id}/streams/oss/retry`,
        {},
      );
      expect(retryClean.status).toBe(422);
      const malformed = await post(
        port,
        `/api/scans/${id}/streams/%2F/retry`,
        {},
      );
      expect(malformed.status).toBe(422);
      const second = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["oss"],
      });
      const running = (await second.json()) as { id: string };
      const retryBusy = await post(
        port,
        `/api/scans/${running.id}/streams/oss/retry`,
        {},
      );
      expect(retryBusy.status).toBe(409);
      const foreign = await post(
        port,
        `/api/scans/${running.id}/streams/oss/skip`,
        {},
        { ...AUTH_HEADERS, origin: "http://evil.test" },
      );
      expect(foreign.status).toBe(403);
      await waitForTerminal(store, running.id);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "exposes gates on the live progress event",
    async () => {
      const slow = holdControl();
      slow.holdPaths.add("b.ts");
      const fast = holdControl();
      const { repo, store, port } = await harness({ agw: slow, oss: fast });
      const started = await post(port, "/api/scans", {
        targetDir: repo,
        streams: ["agw", "oss"],
      });
      const { id } = (await started.json()) as { id: string };
      await waitFor("agw held", () => slow.calls.includes("b.ts"));
      await waitFor(
        "files landed",
        () => store.consolidatedFiles(id).length > 0,
      );
      const progress = await fetch(
        `http://127.0.0.1:${String(port)}/api/scans/${id}/progress`,
        { headers: { "x-codescan-token": TOKEN } },
      );
      const reader = progress.body?.getReader();
      if (reader === undefined) throw new Error("no SSE body");
      const decoder = new TextDecoder();
      let text = "";
      for (;;) {
        const chunk = (await reader.read()) as {
          readonly done: boolean;
          readonly value?: Uint8Array;
        };
        if (chunk.value !== undefined) text += decoder.decode(chunk.value);
        if (text.includes("\ndata: ") || chunk.done) break;
      }
      await reader.cancel();
      const line = text.split("\n").find((entry) => entry.startsWith("data: "));
      expect(line).toBeDefined();
      const data = JSON.parse(
        String(line).slice("data: ".length),
      ) as ProgressDto;
      expect(data.gates?.agw?.state).toBe("running");
      slow.released = true;
      slow.release();
      await waitForTerminal(store, id);
    },
    SCAN_TIMEOUT_MS,
  );
});
