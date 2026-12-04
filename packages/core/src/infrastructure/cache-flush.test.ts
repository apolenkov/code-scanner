// The dirty set detaches BEFORE the await — keys set
// during an in-flight flush must survive into the next flush; a failed
// flush keeps its batch dirty for retry instead of being cleared.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { CacheStore } from "../application/cache.port.js";
import { normalizeFinding } from "../application/fusion.service.js";
import { createFileCacheStore } from "./cache.adapter.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, open: vi.fn(real.open), writeFile: vi.fn(real.writeFile) };
});

const realFs =
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const realOpen = realFs.open;
const realWriteFile = realFs.writeFile;

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "codescan-cache-flush-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  vi.mocked(open).mockImplementation(realOpen);
  vi.mocked(writeFile).mockImplementation(realWriteFile);
  while (dirs.length > 0) rmSync(dirs.pop() ?? "", { recursive: true });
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

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("cache flush dirty-batch detachment", () => {
  it("a key set during an in-flight flush stays dirty and lands in the next flush", async () => {
    const dir = tempDir();
    const store: CacheStore = createFileCacheStore(dir);
    const gate = deferred<void>();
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
    gate.resolve();
    await first;

    // key2 arrived mid-flush — it must not be flushed nor dropped.
    expect(existsSync(join(dir, `${key(1)}.json`))).toBe(true);
    await store.flush();
    expect(existsSync(join(dir, `${key(2)}.json`))).toBe(true);
    const persisted = JSON.parse(
      readFileSync(join(dir, `${key(2)}.json`), "utf8"),
    ) as { findings: unknown[] };
    expect(persisted.findings).toHaveLength(1);
  });

  it("a failed flush keeps the batch dirty — a retry writes the keys", async () => {
    const dir = tempDir();
    const store = createFileCacheStore(dir);
    // Reject every .tmp open while armed — mockImplementationOnce would
    // be consumed by the .gitignore write before the batch files.
    let failTmp = true;
    vi.mocked(open).mockImplementation(async (path, ...rest) => {
      if (failTmp && typeof path === "string" && path.endsWith(".tmp")) {
        throw new Error("ENOSPC");
      }
      return realOpen(path, ...rest);
    });

    store.set(key(3), { findings: [finding("c.ts")] });
    await expect(store.flush()).rejects.toThrow("ENOSPC");
    // The batch stays dirty: retrying writes the key.
    failTmp = false;
    await store.flush();
    expect(existsSync(join(dir, `${key(3)}.json`))).toBe(true);
  });
});
