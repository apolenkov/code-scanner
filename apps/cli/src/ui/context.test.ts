// Finding-context endpoint: boundary tests over a real git repository
// (patterned on run-manager.test.ts) plus a fake blob reader for the
// in-flight semaphore. Every test resets the process-wide rate window.

import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
} from "../test-utils/ui-context.fixture.js";
import type { ContextBlobReader } from "./context.js";
import type { ApiContextResponse } from "./dto.js";
import { uiReadStoreFrom } from "./read.js";

beforeEach(resetFixtures);
afterEach(cleanupFixtures);

describe("GET /api/scans/:id/context over a real git repository", () => {
  it("serves the default radius-3 window with fileSha and no-store", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);

    const res = await getContext(port, "scan-1", {
      path: "note.md",
      line: "5",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await res.json()) as ApiContextResponse;
    expect(Object.keys(body).sort()).toEqual([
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

  it("checks membership with a point lookup, not the whole manifest", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const readStore = uiReadStoreFrom(store);
    const lookups: string[] = [];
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

  it("supports end for multi-line spans and radius for narrow windows", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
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

    const narrow = (await (
      await getContext(port, "scan-1", {
        path: "note.md",
        line: "5",
        radius: "1",
      })
    ).json()) as ApiContextResponse;
    expect(narrow.lines.map(({ n }) => n)).toEqual([4, 5, 6]);
  });

  it("serves context when the scan target is a repository subdirectory", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-"));
    roots.push(root);
    const repo = join(root, "repo");
    await git(root, ["init", "--quiet", "repo"]);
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

  it("rejects bad line/end/radius combinations with invalid-request", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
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
    for (const params of bad) {
      const res = await getContext(port, "scan-1", params);
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("invalid-request");
    }
  });

  it("answers the same 404 for foreign, missing and symlink paths", async () => {
    const { repo } = await makeRepo({
      "note.md": `${MARKER} line\n`,
      "link.md": "points elsewhere\n",
    });
    const store = seedStore({
      repo,
      files: { "note.md": `${MARKER} line\n`, "link.md": "points elsewhere\n" },
      modes: { "note.md": 0o10_0644, "link.md": 0o12_0000 },
    });
    const { port } = await serve(store);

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
    for (const res of [foreign, missing, symlink]) {
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe("not-found");
    }
    expect(await foreign.json()).toEqual(await missing.json());
  });

  it("rejects absolute paths, dot-dot segments and NUL bytes", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);

    for (const path of ["/etc/passwd", "../secret", "a/../../b", "a//b"]) {
      const res = await getContext(port, "scan-1", { path, line: "1" });
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("invalid-request");
    }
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
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    let release!: () => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const releasePromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocking: ContextBlobReader = async () => {
      entered();
      await releasePromise;
      return Buffer.from(tenLines(), "utf8");
    };
    const { port } = await serve(store, { readContextBlob: blocking });
    const params = { path: "note.md", line: "1" };

    const first = getContext(port, "scan-1", params);
    await enteredPromise;
    const busy = await getContext(port, "scan-1", params);
    expect(busy.status).toBe(503);
    expect(await errorCode(busy)).toBe("context-busy");
    expect(busy.headers.get("retry-after")).toBe("1");
    release();
    expect((await first).status).toBe(200);
  });

  it("does not spend rate budget on busy rejections", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    let release!: () => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const releasePromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gated = true;
    const gating: ContextBlobReader = async () => {
      if (gated) {
        gated = false;
        entered();
        await releasePromise;
      }
      return Buffer.from(tenLines(), "utf8");
    };
    const { port } = await serve(store, { readContextBlob: gating });
    const params = { path: "note.md", line: "1" };

    const pending = getContext(port, "scan-1", params);
    await enteredPromise;
    for (let index = 0; index < 30; index += 1) {
      const busy = await getContext(port, "scan-1", params);
      expect(busy.status).toBe(503);
      expect(await errorCode(busy)).toBe("context-busy");
    }
    release();
    expect((await pending).status).toBe(200);
    for (let index = 0; index < 29; index += 1) {
      expect((await getContext(port, "scan-1", params)).status).toBe(200);
    }
    const limited = await getContext(port, "scan-1", params);
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toBe("rate-limited");
  });
});
