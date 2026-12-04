import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { decodeScanSummary, openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CentralRun } from "./central-history.js";
import { queueFixture } from "./test-utils/ui-queue-fixture.js";
import { createUiCacheDeps } from "./ui-cache-warning.js";
import { buildScanDetail, uiReadStoreFrom } from "./ui-read.js";
import { createUiRunManager } from "./ui-run-manager.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, chmod: vi.fn(real.chmod) };
});
const fixtures: Awaited<ReturnType<typeof queueFixture>>[] = [];
const managers: ReturnType<typeof createUiRunManager>[] = [];
afterEach(async () => {
  for (const f of fixtures) for (const finish of f.waiting) finish();
  for (const manager of managers.splice(0)) await manager.shutdown();
  for (const f of fixtures.splice(0)) await f.close();
  vi.restoreAllMocks();
});

describe("UI cache permission warning", { timeout: 30_000 }, () => {
  it("deduplicates both real cache adapters and keeps capture failures nonfatal", async () => {
    const f = await queueFixture();
    fixtures.push(f);
    const real =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises",
      );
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
    const warn = vi.fn();
    const central = {
      recordCachePermissionsWarning: () => {
        throw new Error("synthetic-db-failure");
      },
    } as unknown as CentralRun;
    const deps = createUiCacheDeps({
      cacheDir,
      config: { cacheEnabled: true },
      built: {
        piGate: {
          version: "synthetic",
          concurrency: 1,
          timeoutMs: 1,
          classify: vi.fn(),
        },
      },
      central,
      warn,
    });
    const cache = deps.cache;
    const gate = deps.piGateDecisions;
    if (gate === undefined) throw new Error("expected gate decision cache");
    const key = "a".repeat(64);
    gate.set(key, 0.5);
    await expect(gate.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.",
    );
    await expect(cache.flush()).resolves.toBeUndefined();
    gate.set(key, 0.25);
    await expect(gate.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    const brokenSink = createUiCacheDeps({
      cacheDir,
      config: { cacheEnabled: true },
      built: {},
      central,
      warn: () => {
        throw new Error("synthetic-sink-failure");
      },
    });
    await expect(brokenSink.cache.flush()).resolves.toBeUndefined();
  });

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
      const real =
        await vi.importActual<typeof import("node:fs/promises")>(
          "node:fs/promises",
        );
      vi.mocked(chmod).mockImplementation((path, mode) =>
        path === cacheDir
          ? Promise.reject(
              Object.assign(new Error("synthetic-private-error"), { code }),
            )
          : real.chmod(path, mode),
      );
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
      await vi.waitFor(() =>
        expect(f.store.getScan(id)?.status).toBe("completed"),
      );
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.",
      );
      expect(
        decodeScanSummary(f.store.getScan(id)?.summary).cachePermissionsWarning,
      ).toBe(true);
      const scan = f.store.getScan(id);
      if (scan === undefined) throw new Error("expected completed scan");
      expect(
        buildScanDetail(uiReadStoreFrom(f.store), manager, scan)
          .cachePermissionsWarning,
      ).toBe(true);
      const reopened = openHistory(f.historyPath);
      try {
        expect(
          decodeScanSummary(reopened.getScan(id)?.summary)
            .cachePermissionsWarning,
        ).toBe(true);
        expect(JSON.stringify(reopened.getScan(id)?.summary)).not.toMatch(
          /synthetic-cache-sensitive-path|synthetic-private-error|EPERM|EACCES/,
        );
        expect(JSON.stringify(reopened.getScan(id)?.summary)).not.toContain(
          f.root,
        );
      } finally {
        reopened.close();
      }
    },
  );
});
