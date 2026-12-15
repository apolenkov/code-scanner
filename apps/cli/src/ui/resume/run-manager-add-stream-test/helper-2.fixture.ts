import { execFileSync } from "node:child_process";
import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import {
  builder,
  createRepo,
  deferred,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
  REAL_SCAN_TIMEOUT_MS,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray, type MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";
import type {
  SplitObject0001Type,
  SplitObject0002Type,
  SplitObject0003Type,
  SplitObject0004Type,
  SplitStep0004Context,
  SplitStep0005Context,
  SplitStep0008Context,
  SplitStep0009Context,
  SplitStep0010Context,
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
  SplitStep0026Context,
} from "./helper-1.fixture.js";
import {
  splitStep0002,
  splitStep0003,
  splitStep0006,
  splitStep0007,
  splitStep0011,
} from "./helper-1.fixture.js";

async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { manager, repo, store, expectExcludedRows, root } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["pi"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: REAL_SCAN_TIMEOUT_MS,
  });
  expectExcludedRows(id);
  const exportedBefore = await manager.exportReport(id, join(root, "export-before"));
  expect(exportedBefore.files).toContain("summary.json");
  await manager.addStream(id, { detectorId: "agw" });
  await vi.waitFor(() => expect(store.scanRuns(id)[1]?.status).toBe("completed"), {
    timeout: REAL_SCAN_TIMEOUT_MS,
  });
  expectExcludedRows(id);
  const exportedAfter = await manager.exportReport(id, join(root, "export-after"));
  expect(exportedAfter.files).toContain("summary.json");
}

async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { store, id, manager, repo, pathSetSignatures } = splitContext;
  expect(store.files(id).every((file) => file.verdict === "flagged")).toBe(true);
  await manager.start({
    targetDir: repo,
    streams: ["oss"],
    resumeFrom: id,
    acknowledgeDrift: true,
  });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  expect(store.scanRuns(id).map((run) => run.status)).toEqual([
    "completed",
    "completed",
    "completed",
  ]);
  expect(pathSetSignatures()).toEqual(["a.ts", "a.ts,b.ts", "b.ts"]);
  await manager.shutdown();
}

async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { store, excluded, manager, repo, root } = splitContext;
  const expectExcludedRows = (id: string): void => {
    expect(store.files(id).filter(({ path }) => path !== "source.ts")).toEqual([
      expect.objectContaining({
        path: "blob.bin",
        skipReason: "binary",
        ...excluded,
      }),
      expect.objectContaining({
        path: "link.ts",
        skipReason: "symlink",
        ...excluded,
      }),
    ]);
  };
  await splitStep0004({ manager, repo, store, expectExcludedRows, root });
}

async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { store, id, pathSetSignatures, manager, repo } = splitContext;
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  expect(pathSetSignatures()).toEqual(["a.ts", "a.ts,b.ts", "b.ts"]);
  expect(
    store
      .consolidatedFindings(id)
      .some(
        (finding) =>
          finding.kind === "internal-domain" &&
          finding.paths.includes("a.ts") &&
          finding.paths.includes("b.ts"),
      ),
  ).toBe(true);
  await splitStep0005({ store, id, manager, repo, pathSetSignatures });
}

async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  expect(pathSetSignatures()).toEqual(["a.ts", "b.ts"]);
  expect(store.findings(id)).toEqual([]);
  await writeFile(join(repo, "b.ts"), firstContent);
  await manager.start({
    targetDir: repo,
    streams: ["oss"],
    resumeFrom: id,
    acknowledgeDrift: true,
  });
  await splitStep0009({ store, id, pathSetSignatures, manager, repo });
}

async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0010({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0012({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0014(splitContext: SplitStep0014Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0013({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0014({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0016(splitContext: SplitStep0016Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0015({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0017(splitContext: SplitStep0017Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0016({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0018(splitContext: SplitStep0018Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0017({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0019(splitContext: SplitStep0019Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0018({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0020(splitContext: SplitStep0020Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0019({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0021(splitContext: SplitStep0021Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0020({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0022(splitContext: SplitStep0022Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0021({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0023(splitContext: SplitStep0023Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0022({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0024(splitContext: SplitStep0024Context): Promise<void> {
  const { manager, repo, store, pathSetSignatures, firstContent } = splitContext;
  await splitStep0023({ manager, repo, store, pathSetSignatures, firstContent });
}

function splitObject0001(scannedPathSets: MutableArray<string[]>): SplitObject0001Type {
  return {
    env: env(),
    warn: () => undefined,
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        dependsOnPaths: true,
        scan: ({ paths }) => {
          return splitStep0011(paths, scannedPathSets);
        },
      })),
      close: () => Promise.resolve(),
    }),
  };
}

function splitObject0002(
  historyPath: string,
  started: { readonly promise: Promise<void>; readonly resolve: () => void },
): SplitObject0002Type {
  return {
    historyPath,
    env: env(),
    warn: () => undefined,
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: async ({ signal }) => {
          return splitStep0006(id, started, signal);
        },
      })),
      close: () => Promise.resolve(),
    }),
  };
}

function splitObject0003(
  input: import("../../../stream-activity/wire-detectors.js").DetectorsInput,
  piSuffix: { value: string },
  started: { readonly promise: Promise<void>; readonly resolve: () => void },
): SplitObject0003Type {
  return {
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1${id === "pi" ? piSuffix.value : ""}`,
      scan: async ({ signal }) => {
        return splitStep0007(id, started, signal);
      },
    })),
    close: () => Promise.resolve(),
  };
}

function splitObject0004(
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
): SplitObject0004Type {
  return { store, historyPath, env: env(), preflightDeps, buildDetectors: builder() };
}

function splitStep0025(): void {
  it(
    "exports a Pi run with read-phase exclusions before and after a stream add",
    async () => {
      const { root, historyPath, repo, store } = await createRepo();
      // A NUL byte makes blob.bin a binary pseudo-group; link.ts is a
      // tracked symlink cut before any detector. Committed, so the
      // stream added later sees no drift.
      await writeFile(join(repo, "blob.bin"), Buffer.from([0x50, 0x00, 0x51]));
      await symlink("source.ts", join(repo, "link.ts"));
      execFileSync(GIT_COMMAND, ["add", "blob.bin", "link.ts"], { cwd: repo });
      execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "exclusions"], {
        cwd: repo,
      });
      const manager = createUiRunManager({
        ...splitObject0004(store, historyPath),
      });
      const excluded = {
        piStatus: "technical-skip",
        piReason: "file-excluded",
      };
      await splitStep0008({ store, excluded, manager, repo, root });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

export async function splitStep0026(splitContext: SplitStep0026Context): Promise<void> {
  const { repo, root, store, historyPath, firstContent } = splitContext;
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "distinct files"], {
    cwd: repo,
  });
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: false, dir: join(root, "cache") } }),
  );
  const scannedPathSets = createMutableArray<string[]>();
  const pathSetSignatures = () =>
    scannedPathSets.map((paths) => paths.toSorted().join(",")).toSorted();
  const manager = createUiRunManager({
    store,
    historyPath,
    ...splitObject0001(scannedPathSets),
  });
  await splitStep0024({ manager, repo, store, pathSetSignatures, firstContent });
}

async function splitStep0027(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const piSuffix = { value: "" };
  const started = deferred();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifest,
    buildDetectors: (input) => ({
      ...splitObject0003(input, piSuffix, started),
    }),
  });
  await splitStep0003({ manager, repo, store, started, piSuffix });
}

async function splitStep0028(): Promise<void> {
  const { historyPath, repo, store } = await createRepo(["a.ts", "z.bin"]);
  await writeFile(join(repo, "z.bin"), Buffer.from([0, 1, 2]));
  const started = deferred();
  const manager = createUiRunManager({
    store,
    ...splitObject0002(historyPath, started),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  await manager.addStream(id, {
    detectorId: "pi",
    acknowledgeDrift: true,
  });
  await splitStep0002({ started, manager, id, store });
}

export function splitStep0029(): void {
  it(
    "records binary Pi skips when an added Pi run stops on a text file",
    async () => {
      await splitStep0028();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  it("refuses a repeated pi add-stream whose interrupted run predates the +batch default", async () => {
    await splitStep0027();
  });
  splitStep0025();
}
