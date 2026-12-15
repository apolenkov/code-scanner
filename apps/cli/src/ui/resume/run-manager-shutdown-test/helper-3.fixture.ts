import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Detector } from "@codescan/core";
import { expect, it, vi } from "vitest";

import { createStateCell } from "../../../scan-command/state-cell.js";
import {
  createRepo,
  deferred,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
  REAL_SCAN_TIMEOUT_MS,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";
import type {
  SplitStep0009Context,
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
} from "./helper-1.fixture.js";
import { caseSetup0009, caseStep0011 } from "./helper-1.fixture.js";
import type {
  SplitStep0024Context,
  SplitStep0025Context,
  SplitStep0026Context,
  SplitStep0028Context,
} from "./helper-2.fixture.js";
import {
  splitObject0001,
  splitObject0002,
  splitObject0003,
  splitStep0004,
  splitStep0005,
  splitStep0006,
  splitStep0007,
  splitStep0011,
  splitStep0027,
} from "./helper-2.fixture.js";

function caseSetup0010(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly historyPath: string;
    readonly scan: (
      input: import("@codescan/core").DetectorInput,
    ) => Promise<import("@codescan/core").DetectorResult>;
    readonly manifest: {
      entries: import("../../lifecycle/mutable-collections.js").MutableMap<
        string,
        readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[]
      >;
      readTrackedManifest: (
        scanId: string,
      ) => readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[] | undefined;
      recordTrackedManifest: (
        scanId: string,
        tracked: readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[],
      ) => void;
      recordTrackedHashes: import("vitest").Mock<
        (
          _scanId: string,
          _hashes: readonly import("../../lifecycle/manifest.js").TrackedManifestHash[],
        ) => undefined
      >;
    };
  }>,
): import("../run-manager.js").UiRunManager {
  return splitStep0004(context);
}

export function caseSetup0002(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly historyPath: string;
    readonly scan: (
      input: import("@codescan/core").DetectorInput,
    ) => Promise<import("@codescan/core").DetectorResult>;
    readonly manifest: {
      entries: import("../../lifecycle/mutable-collections.js").MutableMap<
        string,
        readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[]
      >;
      readTrackedManifest: (
        scanId: string,
      ) => readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[] | undefined;
      recordTrackedManifest: (
        scanId: string,
        tracked: readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[],
      ) => void;
      recordTrackedHashes: import("vitest").Mock<
        (
          _scanId: string,
          _hashes: readonly import("../../lifecycle/manifest.js").TrackedManifestHash[],
        ) => undefined
      >;
    };
  }>,
): import("../run-manager.js").UiRunManager {
  return splitStep0005(context);
}

async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { options, probing, release, repo, id, store, initial } = splitContext;
  const manager = createUiRunManager({
    ...options,
    preflightDeps: {
      ...preflightDeps,
      exec: async () => {
        probing.resolve();
        await release.promise;
        return {
          ok: false,
          reason: "failed",
          detail: "synthetic preflight failure",
        };
      },
    },
  });
  await splitStep0006({ manager, repo, id, probing, release, store, initial });
}

async function splitStep0012(splitContext: SplitStep0012Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0011({ manager, repo, added, store, state, calls });
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0012({ manager, repo, added, store, state, calls });
}

async function splitStep0014(splitContext: SplitStep0014Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0013({ manager, repo, added, store, state, calls });
}

async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0014({ manager, repo, added, store, state, calls });
}

async function splitStep0016(splitContext: SplitStep0016Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0015({ manager, repo, added, store, state, calls });
}

async function splitStep0017(splitContext: SplitStep0017Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0016({ manager, repo, added, store, state, calls });
}

async function splitStep0018(splitContext: SplitStep0018Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0017({ manager, repo, added, store, state, calls });
}

async function splitStep0019(splitContext: SplitStep0019Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0018({ manager, repo, added, store, state, calls });
}

async function splitStep0020(splitContext: SplitStep0020Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0019({ manager, repo, added, store, state, calls });
}

async function splitStep0021(splitContext: SplitStep0021Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0020({ manager, repo, added, store, state, calls });
}

async function splitStep0022(splitContext: SplitStep0022Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0021({ manager, repo, added, store, state, calls });
}

async function splitStep0023(splitContext: SplitStep0023Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0022({ manager, repo, added, store, state, calls });
}

async function splitStep0024(splitContext: SplitStep0024Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0023({ manager, repo, added, store, state, calls });
}

async function splitStep0025(splitContext: SplitStep0025Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0024({ manager, repo, added, store, state, calls });
}

async function splitStep0026(splitContext: SplitStep0026Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  await splitStep0025({ manager, repo, added, store, state, calls });
}

async function splitStep0028(splitContext: SplitStep0028Context): Promise<void> {
  const { repo, root, store, historyPath, added } = splitContext;
  await writeFile(join(repo, "checked.ts"), "export const checked = true;\n");
  execFileSync(GIT_COMMAND, ["add", "b.ts", "checked.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "second file"], {
    cwd: repo,
  });
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: false, dir: join(root, "cache") } }),
  );
  const state = { round: 0 };
  const calls = createMutableArray<string>();
  const manager = createUiRunManager({
    store,
    ...splitObject0001(historyPath, calls, state),
  });
  await splitStep0026({ manager, repo, added, store, state, calls });
}

export async function splitStep0029(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  const cleaning = deferred();
  const release = deferred();
  const state = { retry: false };
  const retried = createMutableArray<string>();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    retryAttempts: 0,
    ...splitObject0002({ state, retried, cleaning, release }),
  });
  await splitStep0007({ manager, repo, store, state, cleaning, release, retried });
}

function splitStep0030(): void {
  it.each([false, true])(
    "repeated tail retry restores completed stream results (added=%s)",
    async (added) => {
      const { root, historyPath, repo, store } = await createRepo([
        "source.ts",
        "b.ts",
        "checked.ts",
      ]);
      await writeFile(join(repo, "b.ts"), "export const b = 2;\n");
      await splitStep0028({ repo, root, store, historyPath, added });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

function splitStep0031(): void {
  it(
    "shutdown rejects after the bounded wait when a job never drains",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const manifest = manifestHarness();
      const started = deferred();
      // Ignores the abort signal: the job never leaves the map.
      const scan: Detector["scan"] = () => {
        started.resolve();
        return new Promise<never>(() => undefined);
      };
      // Each read advances the injected clock past the 30 s window, so
      // the test does not wait out the real window; a stuck clock is cut
      // off by the poll backstop instead of spinning forever.
      const now = createStateCell(1000);
      await splitStep0027({ store, historyPath, now, scan, manifest, repo, started });
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0030();
}

export function splitStep0032(): void {
  it("shutdown aborts a running scan and waits until its lease is released", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const scan = caseSetup0009(started);
    const manager = caseSetup0010({ store, historyPath, scan, manifest });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await caseStep0011({ started, manager, store, id });
  });
  splitStep0031();
}

export async function splitStep0033(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  const options = {
    ...splitObject0003(store, historyPath),
  };
  const initial = createUiRunManager(options);
  const { id } = await initial.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"));
  const probing = deferred();
  const release = deferred();
  await splitStep0009({ options, probing, release, repo, id, store, initial });
}
