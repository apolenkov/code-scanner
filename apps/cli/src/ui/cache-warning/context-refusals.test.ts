import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import {
  AUTH_HEADERS,
  cleanupFixtures,
  errorCode,
  getContext,
  git,
  makeRepo,
  MARKER,
  resetFixtures,
  seedStore,
  serve,
  shaOf,
  tenLines,
  TOKEN,
} from "../../test-utils/ui-api/ui-context.fixture.js";
import type { ApiContextResponse } from "./dto.js";

beforeEach(resetFixtures);
afterEach(cleanupFixtures);

describe("GET /api/scans/:id/context over a real git repository", () => {
  it("refuses credential file types without file text", async () => {
    const files = caseConst0001;
    const { repo } = await makeRepo(files);
    const store = seedStore({ repo, files });
    const { port } = await serve(store);
    await caseStep0002(files, port);
  });

  it("reports binary files as context-binary", async () => {
    const binary = Buffer.concat([
      Buffer.from("text start "),
      Buffer.from([0x00, 0x01, 0x02]),
      Buffer.from(" tail\n"),
    ]);
    await splitStep0013(binary);
  });

  it("reports files over 1 MiB as context-too-large", async () => {
    await splitStep0017();
  });

  it("reports a sha256 drift as context-mismatch without file text", async () => {
    await splitStep0009();
  });

  it("sanitizes bidi and control characters without shifting length", async () => {
    const tricky = `ok ${String.fromCharCode(
      0x20_2e,
    )}hidden${String.fromCharCode(0x20_2c, 0x20_0b, 1, 0x06_1c, 0x20_60, 0x20_63, 0xff_f9, 0xff_fa, 0xff_fb)}done\t!\nsecond\n`;
    await splitStep0005(tricky);
  });

  splitStep0019();
});

const caseConst0001: {
  "keys.pem": string;
  "app.env.local": string;
  id_rsa_backup: string;
  ".npmrc": string;
  "key.p8": string;
  "key.ppk": string;
  "state.tfstate": string;
  credentials: string;
  ".git-credentials": string;
  ".pypirc": string;
  ".s3cfg": string;
  ".boto": string;
  ".dockercfg": string;
  id_dsa: string;
  id_dsa_backup: string;
  "secrets.prod": string;
  "fixture.PEM": string;
  ".ENV": string;
  "App.Env.Local": string;
  ID_RSA: string;
  Credentials: string;
} = {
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

async function caseStep0002(
  files: {
    "keys.pem": string;
    "app.env.local": string;
    id_rsa_backup: string;
    ".npmrc": string;
    "key.p8": string;
    "key.ppk": string;
    "state.tfstate": string;
    credentials: string;
    ".git-credentials": string;
    ".pypirc": string;
    ".s3cfg": string;
    ".boto": string;
    ".dockercfg": string;
    id_dsa: string;
    id_dsa_backup: string;
    "secrets.prod": string;
    "fixture.PEM": string;
    ".ENV": string;
    "App.Env.Local": string;
    ID_RSA: string;
    Credentials: string;
  },
  port: number,
): Promise<void> {
  await forEachSequential(Object.keys(files), async (path) => {
    await splitStep0003(port, path);
  });
}

async function splitStep0001(store: import("@codescan/history").HistoryStore): Promise<void> {
  const { port } = await serve(store);
  const ghost = await getContext(port, "ghost", {
    path: "note.md",
    line: "1",
  });
  expect(ghost.status).toBe(404);
  await forEachSequential(["scan-no-head", "scan-no-manifest"], async (id) => {
    const res = await getContext(port, id, {
      path: "note.md",
      line: "1",
    });
    expect(res.status).toBe(503);
    expect(await errorCode(res)).toBe("context-unavailable");
  });
}

async function splitStep0002(
  exported: Response,
  store: import("@codescan/history").HistoryStore,
): Promise<void> {
  expect(await exported.text()).not.toContain(MARKER);
  const surfaces = [
    store.getScan("scan-1"),
    store.findings("scan-1"),
    store.files("scan-1"),
    store.scanRuns("scan-1"),
    store.manifest("scan-1"),
    store.listScans({ limit: 10, offset: 0 }),
  ];
  surfaces.forEach((surface) => {
    {
      expect(JSON.stringify(surface)).not.toContain(MARKER);
    }
  });
}

async function splitStep0003(port: number, path: string): Promise<void> {
  const res = await getContext(port, "scan-1", { path, line: "1" });
  expect(res.status).toBe(422);
  expect(await errorCode(res)).toBe("context-refused");
  expect(await res.text()).not.toContain("body");
}

async function splitStep0004(
  base: string,
  store: import("@codescan/history").HistoryStore,
): Promise<void> {
  const exported = await fetch(`${base}/api/scans/scan-1/report`, {
    method: "POST",
    headers: { ...AUTH_HEADERS, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  await splitStep0002(exported, store);
}

async function splitStep0005(tricky: string): Promise<void> {
  const { repo } = await makeRepo({ "note.md": tricky });
  const store = seedStore({ repo, files: { "note.md": tricky } });
  const { port } = await serve(store);
  const body = (await (
    await getContext(port, "scan-1", { path: "note.md", line: "1" })
  ).json()) as ApiContextResponse;
  const first = body.lines[0]?.text ?? "";
  expect(first).toContain("\t");
  expect(Array.from(first)).toHaveLength(Array.from(tricky.split("\n")[0] ?? "").length);
  [0x20_2e, 0x20_2c, 0x20_0b, 1, 0x06_1c, 0x20_60, 0x20_63, 0xff_f9, 0xff_fa, 0xff_fb].forEach(
    (code) => {
      {
        expect(first).not.toContain(String.fromCharCode(code));
      }
    },
  );
}

async function splitStep0006(
  bareHandle: import("../scan-deps/server.js").UiServerHandle,
  authedHandle: import("../scan-deps/server.js").UiServerHandle,
): Promise<void> {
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
}

async function splitStep0007(store: import("@codescan/history").HistoryStore): Promise<void> {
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
}

async function splitStep0008(
  base: string,
  store: import("@codescan/history").HistoryStore,
): Promise<void> {
  await forEachSequential(
    [
      "/api/scans",
      "/api/scans/scan-1",
      "/api/scans/scan-1/findings",
      "/api/scans/scan-1/files",
      "/api/scans/scan-1/drift",
      "/api/scans/scan-1/progress",
      "/api/health",
    ],
    async (path) => {
      const res = await fetch(`${base}${path}`, { headers: AUTH_HEADERS });
      expect(await res.text()).not.toContain(MARKER);
    },
  );
  await splitStep0004(base, store);
}

async function splitStep0009(): Promise<void> {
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
}

function splitStep0010(): void {
  it("rate-limits after 30 requests a minute with 429", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);
    const params = { path: "note.md", line: "1" };

    await forEachSequential(Array.from({ length: 30 }), async () => {
      const res = await getContext(port, "scan-1", params);
      expect(res.status).toBe(200);
    });
    const limited = await getContext(port, "scan-1", params);
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toBe("rate-limited");
    expect(limited.headers.get("retry-after")).not.toBeNull();
  }, 30_000);
}

function splitStep0011(): void {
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

    await splitStep0008(base, store);
  });
  splitStep0010();
}

function splitStep0012(): void {
  it("rejects POST on the context path with 405", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    const { port } = await serve(store);

    const res = await fetch(`http://127.0.0.1:${String(port)}/api/scans/scan-1/context`, {
      method: "POST",
      headers: { ...AUTH_HEADERS, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(405);
    expect(await errorCode(res)).toBe("method-not-allowed");
  });
  splitStep0011();
}

async function splitStep0013(binary: Buffer<ArrayBuffer>): Promise<void> {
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
}

async function splitStep0014(): Promise<void> {
  const long = `${"a".repeat(399)}😀b\n`;
  const { repo } = await makeRepo({ "note.md": long });
  const store = seedStore({ repo, files: { "note.md": long } });
  const { port } = await serve(store);
  const body = (await (
    await getContext(port, "scan-1", { path: "note.md", line: "1" })
  ).json()) as ApiContextResponse;
  const first = body.lines[0];
  expect(first?.truncated).toBe(true);
  expect(Array.from(first?.text ?? "")).toHaveLength(400);
  expect(first?.text.endsWith("😀")).toBe(true);
}

async function splitStep0015(
  store: import("@codescan/history").HistoryStore,
  repo: string,
): Promise<void> {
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
  await splitStep0001(store);
}

function splitStep0016(): void {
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
    await splitStep0015(store, repo);
  });
  splitStep0012();
}

async function splitStep0017(): Promise<void> {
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
}

async function splitStep0018(): Promise<void> {
  const { repo } = await makeRepo({ "note.md": tenLines() });
  const authed = seedStore({ repo, files: { "note.md": tenLines() } });
  const bare = seedStore({
    id: "scan-2",
    repo,
    files: { "note.md": tenLines() },
  });
  const authedHandle = await serve(authed);
  const bareHandle = await serve(bare, { token: "" });
  await splitStep0006(bareHandle, authedHandle);
}

function splitStep0019(): void {
  it("truncates a 401-code-point line with an emoji on the cut", async () => {
    await splitStep0014();
  });
  it("closes the endpoint under --no-auth and reports health context flags", async () => {
    await splitStep0018();
  });
  it("requires the mutation header and the loopback origin", async () => {
    const { repo } = await makeRepo({ "note.md": tenLines() });
    const store = seedStore({ repo, files: { "note.md": tenLines() } });
    await splitStep0007(store);
  });
  splitStep0016();
}
