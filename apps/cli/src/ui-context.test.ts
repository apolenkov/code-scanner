// Finding-context endpoint: boundary tests over a real git repository
// (patterned on ui-run-manager.test.ts) plus a fake blob reader for the
// in-flight semaphore. Every test resets the process-wide rate window.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ContextBlobReader } from "./ui-context.js";
import { resetContextEndpointState } from "./ui-context.js";
import type { ApiContextResponse } from "./ui-dto.js";
import { uiReadStoreFrom } from "./ui-read.js";
import { createUiServer } from "./ui-server.js";

type UiServerHandle = Awaited<ReturnType<typeof createUiServer>>;
type UiServerOptions = Parameters<typeof createUiServer>[0];

const TOKEN = "context-test-token";
// Absolute path, like ui-run-manager.test.ts — no PATH lookup.
const GIT_COMMAND = "/usr/bin/git";
const MARKER = "CONTEXT-NEEDLE-zx9q7w";

const AUTH_HEADERS = {
  "x-codescan-token": TOKEN,
  "x-codescan-request": "1",
};

const roots: string[] = [];
const stores: HistoryStore[] = [];
const handles: UiServerHandle[] = [];

beforeEach(() => {
  resetContextEndpointState();
});

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close();
  }
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync(GIT_COMMAND, [...args], { cwd, encoding: "utf8" });

const shaOf = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

const makeRepo = async (
  files: Readonly<Record<string, string | Buffer>>,
): Promise<{ readonly root: string; readonly repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-"));
  roots.push(root);
  const repo = join(root, "repo");
  await git(root, ["init", "--quiet", "repo"]);
  git(repo, ["config", "user.email", "context@test.invalid"]);
  git(repo, ["config", "user.name", "Context"]);
  for (const [path, content] of Object.entries(files)) {
    await writeFile(join(repo, path), content);
  }
  git(repo, ["add", ...Object.keys(files)]);
  git(repo, ["commit", "--quiet", "-m", "fixture"]);
  return { root, repo };
};

interface SeedSpec {
  readonly id?: string;
  readonly repo: string;
  readonly headSha?: string | null;
  readonly files: Readonly<Record<string, string | Buffer>>;
  /** sha256 overrides per path (default: hash of the decoded text). */
  readonly shaOverride?: Readonly<Record<string, string>>;
  readonly modes?: Readonly<Record<string, number>>;
}

const seedStore = (spec: SeedSpec): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  const id = spec.id ?? "scan-1";
  const headSha =
    spec.headSha === undefined
      ? git(spec.repo, ["rev-parse", "HEAD"]).trim()
      : spec.headSha;
  store.openScan({
    id,
    targetDir: spec.repo,
    streams: ["agw"],
    configHash: "cfg-1",
    reveal: false,
    total: 1,
    startedAt: 1000,
    ...(headSha === null ? {} : { headSha }),
  });
  store.recordManifest(
    id,
    Object.keys(spec.files).map((path) => ({
      path,
      mode: spec.modes?.[path] ?? 0o10_0644,
    })),
  );
  store.recordManifestHashes(
    id,
    Object.keys(spec.files).map((path) => ({
      path,
      sha256: spec.shaOverride?.[path] ?? shaOf(String(spec.files[path] ?? "")),
    })),
  );
  return store;
};

const staticDir = async (root: string): Promise<string> => {
  const dir = join(root, "ui-dist");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), "<!doctype html><title>ui</title>");
  return dir;
};

const serve = async (
  store: HistoryStore,
  options: Partial<UiServerOptions> = {},
): Promise<UiServerHandle> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-context-dist-"));
  roots.push(root);
  const handle = await createUiServer({
    store: uiReadStoreFrom(store),
    staticDir: await staticDir(root),
    port: 0,
    token: TOKEN,
    ...options,
  });
  handles.push(handle);
  return handle;
};

const contextUrl = (
  port: number,
  scanId: string,
  params: Readonly<Record<string, string>>,
): string => {
  const url = new URL(
    `http://127.0.0.1:${String(port)}/api/scans/${scanId}/context`,
  );
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
};

const getContext = (
  port: number,
  scanId: string,
  params: Readonly<Record<string, string>>,
  headers: Record<string, string> = AUTH_HEADERS,
): Promise<Response> => fetch(contextUrl(port, scanId, params), { headers });

const errorCode = async (res: Response): Promise<string> =>
  ((await res.clone().json()) as { error: { code: string } }).error.code;

const tenLines = (): string =>
  `${Array.from({ length: 10 }, (_, index) =>
    "line ".concat(String(index + 1)),
  ).join("\n")}\n`;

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

  it("refuses credential file types without file text", async () => {
    const files = {
      "keys.pem": "pem body\n",
      "app.env.local": "SECRET=x\n",
      id_rsa_backup: "key body\n",
      ".npmrc": "token\n",
      "key.p8": "p8 body\n",
      "key.ppk": "ppk body\n",
      "state.tfstate": "tfstate body\n",
      credentials: "credentials body\n",
      ".git-credentials": "git-credentials body\n",
      ".pypirc": "pypirc body\n",
      ".s3cfg": "s3cfg body\n",
      ".boto": "boto body\n",
      ".dockercfg": "dockercfg body\n",
      id_dsa: "dsa body\n",
      id_dsa_backup: "dsa backup body\n",
      "secrets.prod": "secrets body\n",
      "fixture.PEM": "upper pem body\n",
      ".ENV": "upper env body\n",
      "App.Env.Local": "mixed env body\n",
      ID_RSA: "upper id_rsa body\n",
      Credentials: "mixed credentials body\n",
    };
    const { repo } = await makeRepo(files);
    const store = seedStore({ repo, files });
    const { port } = await serve(store);

    for (const path of Object.keys(files)) {
      const res = await getContext(port, "scan-1", { path, line: "1" });
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("context-refused");
      expect(await res.text()).not.toContain("body");
    }
  });

  it("reports binary files as context-binary", async () => {
    const binary = Buffer.concat([
      Buffer.from("text start "),
      Buffer.from([0x00, 0x01, 0x02]),
      Buffer.from(" tail\n"),
    ]);
    const { repo } = await makeRepo({ "blob.bin": binary });
    const store = seedStore({
      repo,
      files: { "blob.bin": binary },
      shaOverride: { "blob.bin": shaOf("text start  tail\n") },
    });
    const { port } = await serve(store);

    const res = await getContext(port, "scan-1", {
      path: "blob.bin",
      line: "1",
    });
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("context-binary");
  });

  it("reports files over 1 MiB as context-too-large", async () => {
    const big = `${"x".repeat(1024)}\n`.repeat(1100);
    const { repo } = await makeRepo({ "big.txt": big });
    const store = seedStore({ repo, files: { "big.txt": big } });
    const { port } = await serve(store);

    const res = await getContext(port, "scan-1", {
      path: "big.txt",
      line: "1",
    });
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("context-too-large");
  });

  it("reports a sha256 drift as context-mismatch without file text", async () => {
    const text = `first ${MARKER}\nsecond\n`;
    const { repo } = await makeRepo({ "note.md": text });
    const store = seedStore({
      repo,
      files: { "note.md": text },
      shaOverride: { "note.md": shaOf("other content\n") },
    });
    const { port } = await serve(store);

    const res = await getContext(port, "scan-1", {
      path: "note.md",
      line: "1",
    });
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe("context-mismatch");
    expect(await res.text()).not.toContain(MARKER);
  });

  it("sanitizes bidi and control characters without shifting length", async () => {
    const tricky = `ok ${String.fromCharCode(
      0x20_2e,
    )}hidden${String.fromCharCode(0x20_2c, 0x20_0b, 1, 0x06_1c, 0x20_60, 0x20_63, 0xff_f9, 0xff_fa, 0xff_fb)}done\t!\nsecond\n`;
    const { repo } = await makeRepo({ "note.md": tricky });
    const store = seedStore({ repo, files: { "note.md": tricky } });
    const { port } = await serve(store);

    const body = (await (
      await getContext(port, "scan-1", { path: "note.md", line: "1" })
    ).json()) as ApiContextResponse;
    const first = body.lines[0]?.text ?? "";
    expect(first).toContain("\t");
    expect([...first]).toHaveLength([...(tricky.split("\n")[0] ?? "")].length);
    for (const code of [
      0x20_2e, 0x20_2c, 0x20_0b, 1, 0x06_1c, 0x20_60, 0x20_63, 0xff_f9, 0xff_fa,
      0xff_fb,
    ]) {
      expect(first).not.toContain(String.fromCharCode(code));
    }
  });

  it("truncates a 401-code-point line with an emoji on the cut", async () => {
    const long = `${"a".repeat(399)}😀b\n`;
    const { repo } = await makeRepo({ "note.md": long });
    const store = seedStore({ repo, files: { "note.md": long } });
    const { port } = await serve(store);

    const body = (await (
      await getContext(port, "scan-1", { path: "note.md", line: "1" })
    ).json()) as ApiContextResponse;
    const first = body.lines[0];
    expect(first?.truncated).toBe(true);
    expect([...(first?.text ?? "")]).toHaveLength(400);
    expect(first?.text.endsWith("😀")).toBe(true);
  });

  it("closes the endpoint under --no-auth and reports health context flags", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const authed = seedStore({ repo, files: { "note.md": tenLines() } });
    const bare = seedStore({
      id: "scan-2",
      repo,
      files: { "note.md": tenLines() },
    });
    const authedHandle = await serve(authed);
    const bareHandle = await serve(bare, { token: "" });

    const denied = await getContext(bareHandle.port, "scan-2", {
      path: "note.md",
      line: "1",
    });
    expect(denied.status).toBe(403);
    expect(await errorCode(denied)).toBe("auth-required");

    const bareHealth = (await (
      await fetch(`http://127.0.0.1:${String(bareHandle.port)}/api/health`)
    ).json()) as { ok: boolean; context: boolean };
    expect(bareHealth).toEqual({ ok: true, context: false });
    const authedHealth = (await (
      await fetch(`http://127.0.0.1:${String(authedHandle.port)}/api/health`, {
        headers: AUTH_HEADERS,
      })
    ).json()) as { ok: boolean; context: boolean };
    expect(authedHealth).toEqual({ ok: true, context: true });
  });

  it("requires the mutation header and the loopback origin", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);

    const noMarker = await getContext(
      port,
      "scan-1",
      { path: "note.md", line: "1" },
      { "x-codescan-token": TOKEN },
    );
    expect(noMarker.status).toBe(403);
    expect(await errorCode(noMarker)).toBe("forbidden");

    const foreign = await getContext(
      port,
      "scan-1",
      { path: "note.md", line: "1" },
      { ...AUTH_HEADERS, origin: "http://evil.invalid" },
    );
    expect(foreign.status).toBe(403);
  });

  it("answers 404 for unknown scans and 503 without headSha or manifest", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    store.openScan({
      id: "scan-no-head",
      targetDir: repo,
      streams: ["agw"],
      configHash: "cfg-1",
      reveal: false,
      total: 1,
      startedAt: 1000,
    });
    store.openScan({
      id: "scan-no-manifest",
      targetDir: repo,
      streams: ["agw"],
      configHash: "cfg-1",
      reveal: false,
      total: 1,
      startedAt: 1000,
      headSha: git(repo, ["rev-parse", "HEAD"]).trim(),
    });
    const { port } = await serve(store);

    const ghost = await getContext(port, "ghost", {
      path: "note.md",
      line: "1",
    });
    expect(ghost.status).toBe(404);

    for (const id of ["scan-no-head", "scan-no-manifest"]) {
      const res = await getContext(port, id, {
        path: "note.md",
        line: "1",
      });
      expect(res.status).toBe(503);
      expect(await errorCode(res)).toBe("context-unavailable");
    }
  });

  it("rejects POST on the context path with 405", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);

    const res = await fetch(
      `http://127.0.0.1:${String(port)}/api/scans/scan-1/context`,
      {
        method: "POST",
        headers: { ...AUTH_HEADERS, "content-type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(res.status).toBe(405);
    expect(await errorCode(res)).toBe("method-not-allowed");
  });

  it("keeps file text out of every other endpoint", async () => {
    const text = `all about ${MARKER}\nsecond\n`;
    const { repo } = await makeRepo({ "note.md": text });
    const store = seedStore({ repo, files: { "note.md": text } });
    store.finishScan("scan-1", "completed", null, 2000);
    const { port } = await serve(store);
    const base = `http://127.0.0.1:${String(port)}`;

    const context = await getContext(port, "scan-1", {
      path: "note.md",
      line: "1",
    });
    expect(context.status).toBe(200);
    expect(await context.text()).toContain(MARKER);

    for (const path of [
      "/api/scans",
      "/api/scans/scan-1",
      "/api/scans/scan-1/findings",
      "/api/scans/scan-1/files",
      "/api/scans/scan-1/drift",
      "/api/scans/scan-1/progress",
      "/api/health",
    ]) {
      const res = await fetch(`${base}${path}`, { headers: AUTH_HEADERS });
      expect(await res.text()).not.toContain(MARKER);
    }

    const exported = await fetch(`${base}/api/scans/scan-1/report`, {
      method: "POST",
      headers: { ...AUTH_HEADERS, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(await exported.text()).not.toContain(MARKER);

    const surfaces = [
      store.getScan("scan-1"),
      store.findings("scan-1"),
      store.files("scan-1"),
      store.scanRuns("scan-1"),
      store.manifest("scan-1"),
      store.listScans({ limit: 10, offset: 0 }),
    ];
    for (const surface of surfaces) {
      expect(JSON.stringify(surface)).not.toContain(MARKER);
    }
  });

  it("rate-limits after 30 requests a minute with 429", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);
    const params = { path: "note.md", line: "1" };

    for (let index = 0; index < 30; index += 1) {
      const res = await getContext(port, "scan-1", params);
      expect(res.status).toBe(200);
    }
    const limited = await getContext(port, "scan-1", params);
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toBe("rate-limited");
    expect(limited.headers.get("retry-after")).not.toBeNull();
  }, 30_000);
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
