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
  const real = await importOriginal<typeof import("node:fs/promises")>();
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

describe("UI cache permission warning", { timeout: 30_000 }, () => {
  it("sends one notice per run and keeps capture failures nonfatal", async () => {
    const f = await queueFixture();
    fixtures.push(f);
    const real = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const cacheDir = join(f.root, "cache");
    vi.mocked(chmod).mockImplementation((path, mode) =>
      typeof path === "string" && path.startsWith(cacheDir)
        ? Promise.reject(
            Object.assign(new Error("synthetic-private-error"), {
              code: "EPERM",
            }),
          )
        : real.chmod(path, mode),
    );
    await splitStep0005(cacheDir);
  });

  splitStep0004();
});

interface SplitStep0001Context {
  readonly deps: Pick<import("@codescan/core").ScanDeps, "cache">;
  readonly warn: import("vitest").Mock<
    import("../../../../../node_modules/vitest/dist/chunks/config.d.QBNYCgFU.js").v
  >;
  readonly cacheDir: string;
  readonly central: CentralRun;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { deps, warn, cacheDir, central } = splitContext;
  await expect(deps.cache.flush()).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.",
  );
  await expect(deps.cache.flush()).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(1);
  const brokenSink = createUiCacheDeps({
    cacheDir,
    config: { cacheEnabled: true },
    central,
    warn: () => {
      throw new Error("synthetic-sink-failure");
    },
  });
  await expect(brokenSink.cache.flush()).resolves.toBeUndefined();
}

function splitStep0002(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  id: string,
  manager: import("../resume/run-manager.js").UiRunManager,
): void {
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
}

async function splitStep0003(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  const warn = vi.fn();
  const manager = createUiRunManager({ ...f.managerOptions, warn });
  managers.push(manager);
  const { id } = await manager.start({
    targetDir: f.repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
  f.waiting[0]?.();
  await vi.waitFor(() => expect(f.store.getScan(id)?.status).toBe("completed"));
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.",
  );
  splitStep0002(f, id, manager);
}

function splitStep0004(): void {
  it.each(["EPERM", "EACCES"])(
    "reports %s safely and persists the marker through completion and reopen",
    async (code) => {
      const f = await queueFixture();
      fixtures.push(f);
      await f.manager.shutdown();
      const cacheDir = join(f.root, "cache");
      await writeFile(
        join(f.repo, "code-scanner.config.json"),
        JSON.stringify({ cache: { enabled: true, dir: cacheDir } }),
      );
      const real = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      vi.mocked(chmod).mockImplementation((path, mode) =>
        path === cacheDir
          ? Promise.reject(Object.assign(new Error("synthetic-private-error"), { code }))
          : real.chmod(path, mode),
      );
      await splitStep0003(f);
    },
  );
}

async function splitStep0005(cacheDir: string): Promise<void> {
  const warn = vi.fn();
  const central = {
    recordCachePermissionsWarning: () => {
      throw new Error("synthetic-db-failure");
    },
  } as unknown as CentralRun;
  const deps = createUiCacheDeps({
    cacheDir,
    config: { cacheEnabled: true },
    central,
    warn,
  });
  await splitStep0001({ deps, warn, cacheDir, central });
}
