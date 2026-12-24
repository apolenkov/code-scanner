// The dirty set detaches BEFORE the await — keys set
// during an in-flight flush must survive into the next flush; a failed
// flush keeps its batch dirty for retry instead of being cleared.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type * as nodeFsPromises from "node:fs/promises";
import { open, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { normalizeFinding } from "../../application/fusion-mask/fusion.service.js";
import type { CacheStore } from "../../application/ports/cache.port.js";
import { createFileCacheStore } from "./cache.adapter.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof nodeFsPromises>();
  return { ...real, open: vi.fn(real.open), writeFile: vi.fn(real.writeFile) };
});

const realFs = await vi.importActual<typeof nodeFsPromises>("node:fs/promises");
const realOpen = realFs.open;
const realWriteFile = realFs.writeFile;

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "codescan-cache-flush-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

afterEach(() => {
  vi.mocked(open).mockImplementation(realOpen);
  vi.mocked(writeFile).mockImplementation(realWriteFile);
});

const finding = (path: string) =>
  normalizeFinding(
    {
      kind: "internal-domain",
      span: { startLine: 1, endLine: 1 },
      excerpt: "x",
      confidence: "medium",
      detectorVersion: "oss@1",
    },
    { path, detector: "oss", reveal: false },
  );

const key = (n: number): string => n.toString(16).padStart(64, "0");

const inFlightFlushTest = (): void => {
  it("a key set during an in-flight flush stays dirty and lands in the next flush", async () => {
    const dir = tempDir();
    const store: CacheStore = createFileCacheStore(dir);
    const gate = Promise.withResolvers<undefined>();
    // Stall only the findings-file writes (.tmp), not .gitignore —
    // the flush's dirty snapshot must already exist when the late key lands.
    // The adapter writes entries via open()+handle.writeFile, so the
    // stall hooks the open() call.
    vi.mocked(open).mockImplementation(async (path, ...rest) => {
      if (typeof path === "string" && path.endsWith(".tmp")) {
        await gate.promise;
      }
      return realOpen(path, ...rest);
    });

    store.set(key(1), { findings: [finding("a.ts")] });
    const first = store.flush();
    store.set(key(2), { findings: [finding("b.ts")] });
    gate.resolve(undefined);
    await first;

    // key2 arrived mid-flush — it must not be flushed nor dropped.
    expect(existsSync(join(dir, `${key(1)}.json`))).toBe(true);
    await store.flush();
    expect(existsSync(join(dir, `${key(2)}.json`))).toBe(true);
    const persisted = JSON.parse(readFileSync(join(dir, `${key(2)}.json`), "utf8")) as {
      findings: unknown[];
    };
    expect(persisted.findings).toHaveLength(1);
  });
};

const failedFlushTest = (): void => {
  it("a failed flush keeps the batch dirty — a retry writes the keys", async () => {
    const dir = tempDir();
    const store = createFileCacheStore(dir);
    // The first tmp-file open fails; the retry falls back to the real open.
    vi.mocked(open).mockImplementation(realOpen);
    vi.mocked(open).mockImplementationOnce(async (path, ...rest) => {
      if (typeof path === "string" && path.endsWith(".tmp")) {
        throw new Error("ENOSPC");
      }
      return realOpen(path, ...rest);
    });

    store.set(key(3), { findings: [finding("c.ts")] });
    await expect(store.flush()).rejects.toThrow("ENOSPC");
    // The batch stays dirty: retrying writes the key.
    await store.flush();
    expect(existsSync(join(dir, `${key(3)}.json`))).toBe(true);
  });
};

describe("cache flush dirty-batch detachment", () => {
  inFlightFlushTest();
  failedFlushTest();
});
