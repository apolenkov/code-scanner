import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Detector, DetectorId } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { vi } from "vitest";

import type { TrackedManifestEntry } from "../ui/run-operations.js";
import type { BuiltDetectors, DetectorsInput } from "../wire-detectors.js";

/** Real scans: seconds on a loaded CI container, not the default 5 s. */
export const REAL_SCAN_TIMEOUT_MS = 30_000;

export const GIT_COMMAND = "/usr/bin/git";

export const resources: {
  readonly roots: string[];
  readonly stores: ReturnType<typeof openHistory>[];
} = { roots: [], stores: [] };

export const deferred = (): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} => {
  const state: { resolve?: () => void } = {};
  return {
    promise: new Promise((resolve) => {
      state.resolve = resolve;
    }),
    resolve: () => state.resolve?.(),
  };
};

export const createRepo = async (
  files: readonly string[] = ["source.ts"],
): Promise<{
  readonly root: string;
  readonly historyPath: string;
  readonly repo: string;
  readonly store: ReturnType<typeof openHistory>;
}> => {
  const root = await mkdtemp(join(tmpdir(), "code-scanner-ui-run-"));
  const repo = join(root, "repo");
  await mkdir(repo);
  for (const file of files) {
    await writeFile(
      join(repo, file),
      file === "source.ts" ? "const safe = true;\n" : "",
    );
  }
  execFileSync(GIT_COMMAND, ["init", "--quiet"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["config", "user.email", "test@example.invalid"], {
    cwd: repo,
  });
  execFileSync(GIT_COMMAND, ["config", "user.name", "Test"], { cwd: repo });
  if (files.length > 0) {
    execFileSync(GIT_COMMAND, ["add", ...files], { cwd: repo });
  }
  execFileSync(
    GIT_COMMAND,
    ["commit", "--quiet", "--allow-empty", "-m", "fixture"],
    {
      cwd: repo,
    },
  );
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
  exec: () => Promise.resolve({ ok: true as const }),
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
};

export const manifestHarness = () => {
  const entries = new Map<string, readonly TrackedManifestEntry[]>();
  return {
    entries,
    readTrackedManifest: (scanId: string) => entries.get(scanId),
    recordTrackedManifest: (
      scanId: string,
      tracked: readonly TrackedManifestEntry[],
    ) => entries.set(scanId, tracked),
    recordTrackedHashes: vi.fn(
      (_scanId: string, _hashes: readonly ManifestHashEntry[]) => undefined,
    ),
  };
};

interface ManifestHashEntry {
  readonly path: string;
  readonly sha256: string;
}

export const cleanupRuns = async () => {
  vi.useRealTimers();
  for (const store of resources.stores.splice(0)) store.close();
  await Promise.all(
    resources.roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
};
