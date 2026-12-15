// Finding-context endpoint: boundary tests over a real git repository
// (patterned on run-manager.test.ts) plus a fake blob reader for the
// in-flight semaphore. Every test resets the process-wide rate window.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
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
} from "../../test-utils/ui-api/ui-context.fixture.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../read/read.js";
import type { ContextBlobReader } from "./context.js";
import type { ApiContextResponse } from "./dto.js";

beforeEach(resetFixtures);
afterEach(cleanupFixtures);

describe("GET /api/scans/:id/context over a real git repository", () => {
  it("serves the default radius-3 window with fileSha and no-store", async () => {
    await splitStep0009();
  });

  it("checks membership with a point lookup, not the whole manifest", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    await splitStep0012(repo);
  });

  it("supports end for multi-line spans and radius for narrow windows", async () => {
    await splitStep0008();
  });

  it("serves context when the scan target is a repository subdirectory", async () => {
    await splitStep0010();
  });

  it("rejects bad line/end/radius combinations with invalid-request", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    await splitStep0014(repo);
  });

  splitStep0006();
});

describe("context in-flight semaphore", () => {
  it("answers the second parallel request with 503 context-busy", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const blocking: ContextBlobReader = async () => {
      entered.resolve(undefined);
      await release.promise;
      return Buffer.from(tenLines(), "utf8");
    };
    const { port } = await serve(store, { readContextBlob: blocking });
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

  splitStep0004();
});

function caseSetup0004(repo: string): import("@codescan/history").HistoryStore {
  return seedStore({
    repo,
    files: { "note.md": `${MARKER} line\n`, "link.md": "points elsewhere\n" },
    modes: { "note.md": 0o10_0644, "link.md": 0o12_0000 },
  });
}

async function caseSetup0005(port: number): Promise<Response> {
  return await getContext(port, "scan-1", {
    path: "other.md",
    line: "1",
  });
}

async function caseSetup0006(port: number): Promise<Response> {
  return await getContext(port, "scan-1", {
    path: "nope/missing.md",
    line: "1",
  });
}

async function caseSetup0007(port: number): Promise<Response> {
  return await getContext(port, "scan-1", {
    path: "link.md",
    line: "1",
  });
}

async function caseStep0008(
  foreign: Response,
  missing: Response,
  symlink: Response,
): Promise<void> {
  await forEachSequential([foreign, missing, symlink], async (res) => {
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("not-found");
  });
  expect(await foreign.json()).toEqual(await missing.json());
}

function splitStep0001(): void {
  it("rejects absolute paths, dot-dot segments and NUL bytes", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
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
}

async function splitStep0002(
  port: number,
  entered: PromiseWithResolvers<undefined>,
  release: PromiseWithResolvers<undefined>,
): Promise<void> {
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
}

async function splitStep0003(repo: string): Promise<void> {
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
}

function splitStep0004(): void {
  it("does not spend rate budget on busy rejections", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const gated = createStateCell(true);
    const gating: ContextBlobReader = async () => {
      if (gated.get()) {
        setCell(gated, false);
        entered.resolve(undefined);
        await release.promise;
      }
      return Buffer.from(tenLines(), "utf8");
    };
    const { port } = await serve(store, { readContextBlob: gating });
    await splitStep0002(port, entered, release);
  });
}

async function splitStep0005(res: Response): Promise<void> {
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  const body = (await res.json()) as ApiContextResponse;
  expect(Object.keys(body).toSorted()).toEqual(["fileSha", "hit", "hitLine", "lines"]);
  expect(body.hit).toEqual({ start: 5, end: 5 });
  expect(body.hitLine).toBe(5);
  expect(body.fileSha).toBe(shaOf(tenLines()));
  expect(body.lines.map(({ n }) => n)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  expect(body.lines[3]).toMatchObject({
    n: 5,
    text: "line 5",
    truncated: false,
  });
}

function splitStep0006(): void {
  it("answers the same 404 for foreign, missing and symlink paths", async () => {
    const { repo } = await makeRepo({
      "note.md": `${MARKER} line\n`,
      "link.md": "points elsewhere\n",
    });
    const store = caseSetup0004(repo);
    const { port } = await serve(store);
    const foreign = await caseSetup0005(port);
    const missing = await caseSetup0006(port);
    const symlink = await caseSetup0007(port);
    await caseStep0008(foreign, missing, symlink);
  });
  splitStep0001();
}

async function splitStep0007(span: ApiContextResponse, port: number): Promise<void> {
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
}

async function splitStep0008(): Promise<void> {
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
  await splitStep0007(span, port);
}

async function splitStep0009(): Promise<void> {
  const { repo } = await makeRepo({ "note.md": tenLines() });
  const store = seedStore({ repo, files: { "note.md": tenLines() } });
  const { port } = await serve(store);
  const res = await getContext(port, "scan-1", {
    path: "note.md",
    line: "5",
  });
  await splitStep0005(res);
}

async function splitStep0010(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-"));
  roots.push(root);
  const repo = join(root, "repo");
  git(root, ["init", "--quiet", "repo"]);
  git(repo, ["config", "user.email", "context@test.invalid"]);
  git(repo, ["config", "user.name", "Context"]);
  await mkdir(join(repo, "sub"), { recursive: true });
  await splitStep0003(repo);
}

async function splitStep0011(
  port: number,
  lookups: import("../lifecycle/mutable-array.js").MutableArray<string>,
): Promise<void> {
  const res = await getContext(port, "scan-1", {
    path: "note.md",
    line: "5",
  });
  expect(res.status).toBe(200);
  expect(lookups).toEqual(["scan-1:note.md"]);
}

async function splitStep0012(repo: string): Promise<void> {
  const store = seedStore({ repo, files: { "note.md": tenLines() } });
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
  await splitStep0011(port, lookups);
}

async function splitStep0013(bad: readonly Record<string, string>[], port: number): Promise<void> {
  await forEachSequential(bad, async (params) => {
    const res = await getContext(port, "scan-1", params);
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("invalid-request");
  });
}

async function splitStep0014(repo: string): Promise<void> {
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
  await splitStep0013(bad, port);
}
