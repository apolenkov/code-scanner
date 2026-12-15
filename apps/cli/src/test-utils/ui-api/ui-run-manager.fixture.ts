import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Detector, DetectorId } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { type Mock, vi } from "vitest";

import type { BuiltDetectors, DetectorsInput } from "../../stream-activity/wire-detectors.js";
import {
  createMutableArray,
  createMutableMap,
  type MutableArray,
  type MutableMap,
} from "../../ui/lifecycle/mutable-collections.js";
import type { TrackedManifestEntry } from "../../ui/resume/run-operations.js";
import { forEachSequential } from "../async-fixture/async-fixture.js";
import { setField } from "../async-fixture/mutable-fixture.js";

/** Real scans: seconds on a loaded CI container, not the default 5 s. */
export const REAL_SCAN_TIMEOUT_MS = 30_000;

export const GIT_COMMAND = "/usr/bin/git";

const git = (repo: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, args, { cwd: repo });
};

export const resources: {
  readonly roots: MutableArray<string>;
  readonly stores: MutableArray<ReturnType<typeof openHistory>>;
} = { roots: createMutableArray(), stores: createMutableArray() };

export const deferred = (): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} => {
  const state: { resolve?: () => void } = {};
  return {
    promise: new Promise((resolve) => {
      setField(state, "resolve", resolve);
    }),
    resolve: () => state.resolve?.(),
  };
};

interface RepoFixture {
  readonly root: string;
  readonly historyPath: string;
  readonly repo: string;
  readonly store: ReturnType<typeof openHistory>;
}

export const createRepo = async (
  files: readonly string[] = ["source.ts"],
): Promise<RepoFixture> => {
  const root = await mkdtemp(join(tmpdir(), "code-scanner-ui-run-"));
  const repo = join(root, "repo");
  await mkdir(repo);
  await forEachSequential(files, async (file) => {
    await writeFile(join(repo, file), file === "source.ts" ? "const safe = true;\n" : "");
  });
  git(repo, ["init", "--quiet"]);
  git(repo, ["config", "user.email", "test@example.invalid"]);
  git(repo, ["config", "user.name", "Test"]);
  if (files.length > 0) {
    git(repo, ["add", ...files]);
  }
  git(repo, ["commit", "--quiet", "--allow-empty", "-m", "fixture"]);
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { dir: join(root, "cache") } }),
  );
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  resources.roots.push(root);
  resources.stores.push(store);
  return { root, historyPath, repo, store };
};

export const builder =
  (
    onScan?: (id: DetectorId, path: string) => void,
    scanImpl?: Detector["scan"],
  ): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id: id,
      version: `${id}@test-v1`,
      scan:
        scanImpl ??
        (({ item }) => {
          onScan?.(id, item.path);
          return Promise.resolve({ status: "ok", findings: [] });
        }),
    })),
    close: () => Promise.resolve(),
  });

export const env = (): NodeJS.ProcessEnv => ({
  AGW_BASE_URL: "https://agw.example.invalid/v1",
  AGW_API_KEY: "sentinel-agw-key",
  AGW_USER_ID: "sentinel-agw-user",
  TEST_PI_API_KEY: "sentinel-pi-key",
});

export const preflightDeps = {
  exec: (): Promise<{ readonly ok: true }> => Promise.resolve({ ok: true as const }),
  probeUrl: (): Promise<{ readonly ok: boolean }> => Promise.resolve({ ok: true }),
  exists: (): Promise<boolean> => Promise.resolve(true),
};

interface ManifestHarness {
  readonly entries: MutableMap<string, readonly TrackedManifestEntry[]>;
  readonly readTrackedManifest: (scanId: string) => readonly TrackedManifestEntry[] | undefined;
  readonly recordTrackedManifest: (
    scanId: string,
    tracked: readonly TrackedManifestEntry[],
  ) => void;
  readonly recordTrackedHashes: Mock<
    (scanId: string, hashes: readonly ManifestHashEntry[]) => undefined
  >;
}

export const manifestHarness = (): ManifestHarness => {
  const entries = createMutableMap<string, readonly TrackedManifestEntry[]>();
  return {
    entries,
    readTrackedManifest: (scanId: string) => entries.get(scanId),
    recordTrackedManifest: (scanId: string, tracked: readonly TrackedManifestEntry[]) => {
      entries.set(scanId, tracked);
    },
    recordTrackedHashes: vi.fn(() => undefined),
  };
};

interface ManifestHashEntry {
  readonly path: string;
  readonly sha256: string;
}

export const cleanupRuns = async (): Promise<void> => {
  vi.useRealTimers();
  resources.stores.splice(0).forEach((store) => {
    store.close();
  });
  await Promise.all(
    resources.roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
};
