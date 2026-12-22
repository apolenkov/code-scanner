import type * as nodeFsPromises from "node:fs/promises";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { decodeScanSummary, openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CentralRun } from "../../central/history.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { buildScanDetail, uiReadStoreFrom } from "../read/read.js";
import { createUiRunManager } from "../resume/run-manager.js";
import { createUiCacheDeps } from "./cache-warning.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof nodeFsPromises>();
  return { ...real, chmod: vi.fn(real.chmod) };
});

const fixtures = createMutableArray<Awaited<ReturnType<typeof queueFixture>>>();
const managers = createMutableArray<ReturnType<typeof createUiRunManager>>();

afterEach(async () => {
  fixtures.forEach((f) => {
    f.waiting.forEach((finish) => {
      finish();
    });
  });
  await forEachSequential(managers.splice(0), async (manager) => {
    await manager.shutdown();
  });
  await forEachSequential(fixtures.splice(0), async (f) => {
    await f.close();
  });
  vi.restoreAllMocks();
});

const failChmodUnder = async (cacheDir: string): Promise<void> => {
  const real = await vi.importActual<typeof nodeFsPromises>("node:fs/promises");
  vi.mocked(chmod).mockImplementation((path, mode) =>
    typeof path === "string" && path.startsWith(cacheDir)
      ? Promise.reject(
          Object.assign(new Error("synthetic-private-error"), {
            code: "EPERM",
          }),
        )
      : real.chmod(path, mode),
  );
};

const mockChmodFailureAt = async (cacheDir: string, code: string): Promise<void> => {
  const real = await vi.importActual<typeof nodeFsPromises>("node:fs/promises");
  vi.mocked(chmod).mockImplementation((path, mode) =>
    path === cacheDir
      ? Promise.reject(Object.assign(new Error("synthetic-private-error"), { code }))
      : real.chmod(path, mode),
  );
};

const failingCentral = (): CentralRun =>
  ({
    recordCachePermissionsWarning: () => {
      throw new Error("synthetic-db-failure");
    },
  }) as unknown as CentralRun;

const prepareFailingCacheDir = async (): Promise<string> => {
  const f = await queueFixture();
  fixtures.push(f);
  const cacheDir = join(f.root, "cache");
  await failChmodUnder(cacheDir);
  return cacheDir;
};

const startFailingCacheScan = async (code: string) => {
  const f = await queueFixture();
  fixtures.push(f);
  await f.manager.shutdown();
  const cacheDir = join(f.root, "cache");
  await writeFile(
    join(f.repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: true, dir: cacheDir } }),
  );
  await mockChmodFailureAt(cacheDir, code);
  const warn = vi.fn();
  const manager = createUiRunManager({ ...f.managerOptions, warn });
  managers.push(manager);
  const { id } = await manager.start({
    targetDir: f.repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  await vi.waitFor(() => {
    expect(f.waiting).toHaveLength(1);
  });
  f.waiting[0]?.();
  await vi.waitFor(() => {
    expect(f.store.getScan(id)?.status).toBe("completed");
  });
  return { f, id, manager, warn };
};

describe("UI cache permission warning", { timeout: 30_000 }, () => {
  it("sends one notice per run and keeps capture failures nonfatal", async () => {
    const cacheDir = await prepareFailingCacheDir();
    const warn = vi.fn();
    const deps = createUiCacheDeps({
      cacheDir,
      config: { cacheEnabled: true },
      central: failingCentral(),
      warn,
    });

    await expect(deps.cache.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.",
    );
    await expect(deps.cache.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("cache permission notice isolation", { timeout: 30_000 }, () => {
  it("keeps a throwing warning sink nonfatal", async () => {
    const cacheDir = await prepareFailingCacheDir();
    const brokenSink = createUiCacheDeps({
      cacheDir,
      config: { cacheEnabled: true },
      central: failingCentral(),
      warn: () => {
        throw new Error("synthetic-sink-failure");
      },
    });

    await expect(brokenSink.cache.flush()).resolves.toBeUndefined();
  });
});

describe("cache permission marker persistence", { timeout: 30_000 }, () => {
  it.each(["EPERM", "EACCES"])(
    "reports %s safely and persists the marker through completion and reopen",
    async (code) => {
      const { f, id, manager, warn } = await startFailingCacheScan(code);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.",
      );
      expect(decodeScanSummary(f.store.getScan(id)?.summary).cachePermissionsWarning).toBe(true);
      const scan = f.store.getScan(id);
      if (scan === undefined) throw new Error("expected completed scan");
      expect(buildScanDetail(uiReadStoreFrom(f.store), manager, scan).cachePermissionsWarning).toBe(
        true,
      );
      const reopened = openHistory(f.historyPath);
      try {
        expect(decodeScanSummary(reopened.getScan(id)?.summary).cachePermissionsWarning).toBe(true);
        expect(JSON.stringify(reopened.getScan(id)?.summary)).not.toMatch(
          /synthetic-cache-sensitive-path|synthetic-private-error|EPERM|EACCES/,
        );
        expect(JSON.stringify(reopened.getScan(id)?.summary)).not.toContain(f.root);
      } finally {
        reopened.close();
      }
    },
  );
});
