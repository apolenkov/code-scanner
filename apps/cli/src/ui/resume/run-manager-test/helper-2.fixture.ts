import { execFileSync } from "node:child_process";
import { realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { expect, it, vi } from "vitest";

import { forEachSequential } from "../../../test-utils/async-fixture/async-fixture.js";
import {
  builder,
  createRepo,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
  REAL_SCAN_TIMEOUT_MS,
  resources,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { UiProgressEvent } from "../../cache-warning/dto.js";
import { createMutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiDriftProbe, createUiRunManager } from "../run-manager.js";
import type { TrackedManifestEntry } from "../run-operations.js";
import type {
  SplitObject0001Type,
  SplitObject0002Type,
  SplitObject0003Type,
  SplitStep0001Context,
  SplitStep0002Context,
  SplitStep0003Context,
  SplitStep0004Context,
  SplitStep0006Context,
  SplitStep0007Context,
  SplitStep0009Context,
  SplitStep0011Context,
  SplitStep0013Context,
  SplitStep0015Context,
  SplitStep0026Context,
} from "./helper-1.fixture.js";
import {
  openedScan,
  openLegacyJudgedScan,
  splitStep0005,
  splitStep0008,
  splitStep0012,
} from "./helper-1.fixture.js";

async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { store, owner, runId, unsubscribe, events } = splitContext;
  store.updateProgress("scan-sse", 6, 10, owner);
  await vi.advanceTimersByTimeAsync(25);
  store.finishScanRun(runId, {
    owner,
    status: "completed",
    markStream: "agw",
  });
  store.releaseRun(owner);
  await vi.advanceTimersByTimeAsync(25);
  unsubscribe();
  expect(events.map(({ type }) => type)).toEqual(["progress", "progress", "done"]);
  expect(events[0]?.data).toMatchObject({ done: 5, total: 10 });
  expect(events[1]?.data).toMatchObject({ done: 6, total: 10 });
  expect(events[2]?.data).toMatchObject({ status: "stopped-deadline" });
  store.close();
  resources.stores.splice(resources.stores.indexOf(store), 1);
}

async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { timings, store, id, manifest, pathsAtDispatch, manager, root } = splitContext;
  expect(typeof timings.totalWallMs).toBe("number");
  expect(store.files(id).map((file) => file.path)).toEqual(["source.ts"]);
  expect(JSON.stringify(store.getScan(id)?.request)).not.toContain("sentinel-");
  expect(store.lockState(id)).toBeUndefined();
  expect(manifest.entries.get(id)).toEqual([{ path: "source.ts", mode: 0o10_0644 }]);
  expect(pathsAtDispatch).toEqual([[{ path: "source.ts", mode: 0o10_0644 }]]);
  const recordedHashes = manifest.recordTrackedHashes.mock.calls[0]?.[1];
  expect(recordedHashes).toHaveLength(1);
  expect(recordedHashes?.[0]?.path).toBe("source.ts");
  expect(typeof recordedHashes?.[0]?.sha256).toBe("string");
  const exported = await manager.exportReport(id);
  expect(exported.outDir.startsWith(`${await realpath(root)}/code-scanner-report-`)).toBe(true);
  expect(exported.files).toContain("findings.json");
  expect(exported.files).toContain("summary.json");
}

async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  receivedText.clear();
  await rm(join(repo, "nested"), { recursive: true, force: true });
  await symlink(outside, join(repo, "nested"), "dir");
  await manager.addStream(id, {
    detectorId: "pi",
    acknowledgeDrift: true,
  });
  await vi.waitFor(() => expect(store.scanRuns(id)[1]?.status).toBe("completed"), {
    timeout: 5000,
  });
  expect(receivedText).not.toContain(externalContent);
}

async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { summary, store, id, manifest, pathsAtDispatch, manager, root } = splitContext;
  if (summary === null || typeof summary !== "object" || !("timings" in summary)) {
    throw new Error("expected Pi report timings in scan history");
  }
  const timings = summary.timings;
  if (timings === null || typeof timings !== "object" || !("totalWallMs" in timings)) {
    throw new Error("expected Pi report timings in scan history");
  }
  await splitStep0002({ timings, store, id, manifest, pathsAtDispatch, manager, root });
}

async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { manager, repo, store, manifest, pathsAtDispatch, root } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: REAL_SCAN_TIMEOUT_MS,
  });
  const summary = store.getScan(id)?.summary;
  expect(summary).toMatchObject({
    pi: {
      piCoverage: { eligible: 0, selected: 0, checked: 0, calls: 0 },
      piProvenance: null,
    },
    timings: {
      piCallMs: 0,
    },
  });
  await splitStep0004({ summary, store, id, manifest, pathsAtDispatch, manager, root });
}

async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0003({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0007({ manager, repo, store, receivedText, outside, externalContent });
}

export async function splitStep0010(
  store: import("@codescan/history").HistoryStore,
): Promise<void> {
  store.finishScan("scan-sse", "stopped-deadline", null, 2000);
  const owner = store.acquireRun("scan-sse", "foreign-owner", 45_000);
  expect(owner).toBe("foreign-owner");
  if (owner === undefined) throw new Error("expected the run lease");
  const runId = store.openStreamRun("scan-sse", "agw", "agw@1", "stream-fp", {
    owner,
    doneAtStart: 4,
  });
  const manager = createUiRunManager({ store, pollIntervalMs: 25 });
  const events = createMutableArray<UiProgressEvent>();
  const unsubscribe = manager.subscribe("scan-sse", (event) => {
    events.push(event);
  });
  store.updateProgress("scan-sse", 5, 10, owner);
  await vi.advanceTimersByTimeAsync(25);
  await splitStep0001({ store, owner, runId, unsubscribe, events });
}

async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0009({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0011({ manager, repo, store, receivedText, outside, externalContent });
}

async function splitStep0014(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  openLegacyJudgedScan(store, repo, "legacy-resume");
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(),
  });
  await expect(
    manager.start({
      targetDir: repo,
      streams: ["agw"],
      resumeFrom: "legacy-resume",
    }),
  ).rejects.toMatchObject({ code: "judge-deferred" });
}

export async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { manager, repo, store, receivedText, outside, externalContent } = splitContext;
  await splitStep0013({ manager, repo, store, receivedText, outside, externalContent });
}

export async function splitStep0016(): Promise<void> {
  const { root, historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const pathsAtDispatch = createMutableArray<readonly TrackedManifestEntry[] | undefined>();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(undefined, () => {
      pathsAtDispatch.push(manifest.entries.values().next().value);
      return Promise.resolve({ status: "ok", findings: [] });
    }),
    ...manifest,
  });
  await splitStep0006({ manager, repo, store, manifest, pathsAtDispatch, root });
}

function splitStep0018(): void {
  it("rejects adding a stream to a historical Jev-judged scan", async () => {
    const { historyPath, repo, store } = await createRepo();
    openLegacyJudgedScan(store, repo, "legacy-add-stream");
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
    });

    await expect(
      manager.addStream("legacy-add-stream", { detectorId: "pi" }),
    ).rejects.toMatchObject({ code: "judge-deferred" });
  });
}

export function splitStep0020(): void {
  const store = openHistory(":memory:");
  store.openScan(openedScan("scan-remote"));
  store.updateProgress("scan-remote", 4, 10);
  store.finishScan("scan-remote", "completed", null, 2000);
  const owner = store.acquireRun("scan-remote", "foreign-owner", 45_000);
  expect(owner).toBe("foreign-owner");
  if (owner === undefined) throw new Error("expected the run lease");
  const runId = store.openStreamRun("scan-remote", "pi", "pi@1", "stream-fp", {
    owner,
    startedAt: 3000,
    doneAtStart: 4,
  });
  splitStep0008(store, owner, runId);
}

export async function splitStep0022(): Promise<void> {
  const store = openHistory(":memory:");
  store.openScan(openedScan("export-scope"));
  const manager = createUiRunManager({ store, env: env() });
  await forEachSequential(["relative/out", "/repo", "/repo/report", "/repo/.."], async (outDir) => {
    await expect(manager.exportReport("export-scope", outDir)).rejects.toMatchObject({
      code: "invalid-request",
    });
  });
  store.close();
}

function splitStep0024(): void {
  it("persists an empty tracked-file manifest distinctly from a missing one", async () => {
    await splitStep0012();
  });
  it("rejects resuming a historical Jev-judged scan", async () => {
    await splitStep0014();
  });
  splitStep0018();
}

async function splitStep0026(splitContext: SplitStep0026Context): Promise<void> {
  const { manager, repo, store, selected } = splitContext;
  const { id } = await manager.start({
    targetDir: repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });
  expect(selected).toEqual([["fio"]]);
}

export function splitStep0028(): void {
  it("passes a FIO-only selection to the detector builder", async () => {
    const { historyPath, repo, store } = await createRepo();
    const selected = createMutableArray<readonly string[] | undefined>();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: (input) => {
        selected.push(input.ossTools);
        return builder()(input);
      },
    });

    await splitStep0026({ manager, repo, store, selected });
  });
  splitStep0024();
}

export function splitObject0001(
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
  receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>,
): SplitObject0001Type {
  return {
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: ({ item }) => {
          return splitStep0005(receivedText, item);
        },
      })),
      close: () => Promise.resolve(),
    }),
  };
}

function splitObject0002(
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
): SplitObject0002Type {
  return { store, historyPath, env: env(), preflightDeps, buildDetectors: builder() };
}

function splitObject0003(scan: import("@codescan/history").ScanRecord): SplitObject0003Type {
  return {
    headThen: scan.headSha,
    headNow: scan.headSha,
    filesAdded: 1,
    filesRemoved: 0,
    filesModified: 1,
  };
}

export async function splitStep0034(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  const manager = createUiRunManager({
    ...splitObject0002(store, historyPath),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  await writeFile(join(repo, "source.ts"), "const changed = true;\n");
  await writeFile(join(repo, "added.ts"), "const added = true;\n");
  execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
  const scan = store.getScan(id);
  if (scan === undefined) throw new Error("expected the scan record");
  await expect(createUiDriftProbe(store)(scan)).resolves.toMatchObject({
    ...splitObject0003(scan),
  });
}
