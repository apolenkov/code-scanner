// Finding-context endpoint: boundary tests over a real git repository
// (patterned on run-manager.test.ts) plus a fake blob reader for the
// in-flight semaphore. Every test resets the process-wide rate window.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createMutableArray } from "../../state/mutable-collections.js";
import { createStateCell, setCell } from "../../state/state-cell.js";
import { forEachSequential } from "../../test-utils/scan/async-fixture.js";
import {
  cleanupFixtures,
  errorCode,
  getContext,
  git,
  makeRepo,
  MARKER,
  resetFixtures,
  roots,
  seedStore,
  serve,
  shaOf,
  tenLines,
} from "../../test-utils/ui/ui-context.fixture.js";
import type { ApiContextResponse } from "../contract/dto.js";
import { uiReadStoreFrom } from "../read/read.js";
import type { ContextBlobReader } from "./context.js";

beforeEach(resetFixtures);
afterEach(cleanupFixtures);

const seedTenLineStore = async () => {
  const { repo } = await makeRepo({ "note.md": tenLines() });
  const store = seedStore({ repo, files: { "note.md": tenLines() } });
  return { repo, store };
};

const seedPathModesPort = async (): Promise<number> => {
  const files = { "note.md": `${MARKER} line\n`, "link.md": "points elsewhere\n" };
  const { repo } = await makeRepo(files);
  const store = seedStore({
    repo,
    files,
    modes: { "note.md": 0o10_0644, "link.md": 0o12_0000 },
  });
  const { port } = await serve(store);
  return port;
};

const createBlockingReader = (
  entered: PromiseWithResolvers<undefined>,
  release: PromiseWithResolvers<undefined>,
): ContextBlobReader => {
  return async () => {
    entered.resolve(undefined);
    await release.promise;
    return Buffer.from(tenLines(), "utf8");
  };
};

const createGatedReader = (
  entered: PromiseWithResolvers<undefined>,
  release: PromiseWithResolvers<undefined>,
): ContextBlobReader => {
  const gated = createStateCell(true);
  return async () => {
    if (gated.get()) {
      setCell(gated, false);
      entered.resolve(undefined);
      await release.promise;
    }
    return Buffer.from(tenLines(), "utf8");
  };
};

describe("context default window", () => {
  it("serves the default radius-3 window with fileSha and no-store", async () => {
    const { store } = await seedTenLineStore();
    const { port } = await serve(store);

    const res = await getContext(port, "scan-1", {
      path: "note.md",
      line: "5",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await res.json()) as ApiContextResponse;
    expect(Object.keys(body).toSorted((a, b) => a.localeCompare(b))).toEqual([
      "fileSha",
      "hit",
      "hitLine",
      "lines",
    ]);
    expect(body.hit).toEqual({ start: 5, end: 5 });
    expect(body.hitLine).toBe(5);
    expect(body.fileSha).toBe(shaOf(tenLines()));
    expect(body.lines.map(({ n }) => n)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(body.lines[3]).toMatchObject({
      n: 5,
      text: "line 5",
      truncated: false,
    });
  });
});

describe("context span and radius", () => {
  it("supports end for multi-line spans", async () => {
    const { store } = await seedTenLineStore();
    const { port } = await serve(store);

    const span = (await (
      await getContext(port, "scan-1", {
        path: "note.md",
        line: "2",
        end: "4",
      })
    ).json()) as ApiContextResponse;
    expect(span.hit).toEqual({ start: 2, end: 4 });
    expect(span.lines.map(({ n }) => n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("narrows the window with radius", async () => {
    const { store } = await seedTenLineStore();
    const { port } = await serve(store);

    const narrow = (await (
      await getContext(port, "scan-1", {
        path: "note.md",
        line: "5",
        radius: "1",
      })
    ).json()) as ApiContextResponse;
    expect(narrow.lines.map(({ n }) => n)).toEqual([4, 5, 6]);
  });
});

describe("context point manifest lookup", () => {
  it("checks membership with a point lookup, not the whole manifest", async () => {
    const { store } = await seedTenLineStore();
    const readStore = uiReadStoreFrom(store);
    const lookups = createMutableArray<string>();
    const { port } = await serve(store, {
      store: {
        ...readStore,
        manifest: () => {
          throw new Error("whole manifest must not be loaded");
        },
        manifestEntry: (scanId, path) => {
          lookups.push(`${scanId}:${path}`);
          return readStore.manifestEntry(scanId, path);
        },
      },
    });

    const res = await getContext(port, "scan-1", {
      path: "note.md",
      line: "5",
    });
    expect(res.status).toBe(200);
    expect(lookups).toEqual(["scan-1:note.md"]);
  });
});

describe("context subdirectory target", () => {
  it("serves context when the scan target is a repository subdirectory", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-"));
    roots.push(root);
    const repo = join(root, "repo");
    git(root, ["init", "--quiet", "repo"]);
    git(repo, ["config", "user.email", "context@test.invalid"]);
    git(repo, ["config", "user.name", "Context"]);
    await mkdir(join(repo, "sub"), { recursive: true });
    await writeFile(join(repo, "sub", "a.txt"), "sub hello\n");
    git(repo, ["add", "sub/a.txt"]);
    git(repo, ["commit", "--quiet", "-m", "fixture"]);
    const targetDir = join(repo, "sub");
    const store = seedStore({
      repo: targetDir,
      files: { "a.txt": "sub hello\n" },
    });
    const { port } = await serve(store);

    const res = await getContext(port, "scan-1", {
      path: "a.txt",
      line: "1",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiContextResponse;
    expect(body.lines[0]).toMatchObject({ n: 1, text: "sub hello" });
  });
});

describe("context invalid range parameters", () => {
  it("rejects bad line/end/radius combinations with invalid-request", async () => {
    const { store } = await seedTenLineStore();
    const { port } = await serve(store);

    const bad: readonly Record<string, string>[] = [
      { path: "note.md", line: "0" },
      { path: "note.md", line: "x" },
      { path: "note.md", line: "11" },
      { path: "note.md" },
      { line: "5" },
      { path: "note.md", line: "2", end: "1" },
      { path: "note.md", line: "2", end: "15" },
      { path: "note.md", line: "9", end: "11" },
      { path: "note.md", line: "5", radius: "6" },
      { path: "note.md", line: "5", radius: "-1" },
      { path: "note.md", line: "5", end: "6", radius: "1" },
    ];
    await forEachSequential(bad, async (params) => {
      const res = await getContext(port, "scan-1", params);
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("invalid-request");
    });
  });
});

describe("context path errors", () => {
  it("answers the same 404 for foreign, missing and symlink paths", async () => {
    const port = await seedPathModesPort();
    const foreign = await getContext(port, "scan-1", {
      path: "other.md",
      line: "1",
    });
    const missing = await getContext(port, "scan-1", {
      path: "nope/missing.md",
      line: "1",
    });
    const symlink = await getContext(port, "scan-1", {
      path: "link.md",
      line: "1",
    });
    await forEachSequential([foreign, missing, symlink], async (res) => {
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe("not-found");
    });
    expect(await foreign.json()).toEqual(await missing.json());
  });
});

describe("context path syntax", () => {
  it("rejects absolute paths, dot-dot segments and NUL bytes", async () => {
    const { store } = await seedTenLineStore();
    const { port } = await serve(store);
    await forEachSequential(["/etc/passwd", "../secret", "a/../../b", "a//b"], async (path) => {
      const res = await getContext(port, "scan-1", { path, line: "1" });
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("invalid-request");
    });
    const nul = await getContext(port, "scan-1", {
      path: `a${String.fromCharCode(0)}b`,
      line: "1",
    });
    expect(nul.status).toBe(422);
    expect(await errorCode(nul)).toBe("invalid-request");
  });
});

describe("context in-flight semaphore", () => {
  it("answers the second parallel request with 503 context-busy", async () => {
    const { store } = await seedTenLineStore();
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const { port } = await serve(store, {
      readContextBlob: createBlockingReader(entered, release),
    });
    const params = { path: "note.md", line: "1" };

    const first = getContext(port, "scan-1", params);
    await entered.promise;
    const busy = await getContext(port, "scan-1", params);
    expect(busy.status).toBe(503);
    expect(await errorCode(busy)).toBe("context-busy");
    expect(busy.headers.get("retry-after")).toBe("1");
    release.resolve(undefined);
    expect((await first).status).toBe(200);
  });
});

describe("context rate budget under contention", () => {
  it("does not spend rate budget on busy rejections", async () => {
    const { store } = await seedTenLineStore();
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const { port } = await serve(store, {
      readContextBlob: createGatedReader(entered, release),
    });
    const params = { path: "note.md", line: "1" };

    const pending = getContext(port, "scan-1", params);
    await entered.promise;
    await forEachSequential(Array.from({ length: 30 }), async () => {
      const busy = await getContext(port, "scan-1", params);
      expect(busy.status).toBe(503);
      expect(await errorCode(busy)).toBe("context-busy");
    });
    release.resolve(undefined);
    expect((await pending).status).toBe(200);
    await forEachSequential(Array.from({ length: 29 }), async () => {
      expect((await getContext(port, "scan-1", params)).status).toBe(200);
    });
    const limited = await getContext(port, "scan-1", params);
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toBe("rate-limited");
  });
});
