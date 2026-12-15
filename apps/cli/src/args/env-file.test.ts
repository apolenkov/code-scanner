import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, get, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { deleteField, setField } from "../test-utils/async-fixture/mutable-fixture.js";
import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import { loadDotenv } from "./env-file.js";

// Fixed paths (no PATH lookup); the tests skip when the tool is absent.
const OPENSSL_BIN = "/usr/bin/openssl";
const MKFIFO_BIN = "/usr/bin/mkfifo";

const roots = createMutableArray<string>();

const envFile = async (lines: readonly string[]): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-env-"));
  roots.push(dir);
  const path = join(dir, ".env");
  await writeFile(path, lines.join("\n"));
  return path;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("loadDotenv", () => {
  it("refuses AGW_BASE_URL from .env and keeps the exported value", async () => {
    await splitStep0005();
  });

  it("loads a symlink to a regular synthetic credential file", async () => {
    const path = await envFile(["SYNTHETIC_KEY=from-file"]);
    const link = `${path}-link`;
    await symlink(path, link);
    const env: NodeJS.ProcessEnv = {};
    expect(loadDotenv(link, env)).toEqual([]);
    expect(env).toEqual({ SYNTHETIC_KEY: "from-file" });
  });

  it("ignores a regular file over the 1 MiB limit", async () => {
    const path = await envFile([`SYNTHETIC_KEY=${"x".repeat(1_048_576)}`]);
    const env: NodeJS.ProcessEnv = {};
    expect(loadDotenv(path, env)).toEqual([]);
    expect(Object.keys(env)).toEqual([]);
  });

  it.skipIf(!existsSync(MKFIFO_BIN)).each(["direct", "symlink"])(
    "returns without blocking on a %s FIFO with no writer",
    async (kind) => {
      await splitStep0003(kind);
    },
  );

  splitStep0012();
});

describe("loadDotenv case folding", () => {
  it("refuses behaviour-steering keys regardless of case", async () => {
    const path = await envFile([
      "codescan_streams=oss",
      "Code_Scanner_out=/tmp/evil",
      "pi_coding_agent_dir=/tmp/evil",
      "node_options=--require=/tmp/evil.js",
      "SAFE_KEY=1",
    ]);
    const env: NodeJS.ProcessEnv = {};

    const blocked = loadDotenv(path, env);

    // Case-insensitive environments fold these onto the real variables, so
    // the comparison itself has to be case-insensitive everywhere.
    expect([...blocked].sort()).toEqual([
      "Code_Scanner_out",
      "codescan_streams",
      "node_options",
      "pi_coding_agent_dir",
    ]);
    expect(env.SAFE_KEY).toBe("1");
    expect(env.codescan_streams).toBeUndefined();
  });
});

function caseSetup0007(path: string): string {
  return `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const read = fs.readSync;
      const close = fs.closeSync;
      let closed = false;
      fs.readSync = (fd, buffer, offset, length, position) => read(fd, buffer, offset, Math.min(length, 3), position);
      fs.closeSync = (...args) => { closed = true; return close(...args); };
      syncBuiltinESMExports();
      const { loadDotenv } = await import(${JSON.stringify(new URL("./env-file.ts", import.meta.url).href)});
      const env = {}; loadDotenv(${JSON.stringify(path)}, env);
      process.stdout.write(JSON.stringify({ env, closed }));
    `;
}

function caseSetup0008(code: string): import("node:child_process").SpawnSyncReturns<string> {
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    timeout: 1000,
    killSignal: "SIGKILL",
  });
}

function caseStep0009(result: import("node:child_process").SpawnSyncReturns<string>): void {
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    env: { SYNTHETIC_KEY: "complete", SECOND_KEY: "present" },
    closed: true,
  });
}

function caseSetup0004(path: string): string {
  return `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const path = ${JSON.stringify(path)};
      const stat = fs.fstatSync;
      const close = fs.closeSync;
      let closed = false;
      fs.fstatSync = (...args) => {
        const info = stat(...args);
        fs.appendFileSync(path, "x".repeat(1_048_576));
        return info;
      };
      fs.closeSync = (...args) => { closed = true; return close(...args); };
      syncBuiltinESMExports();
      const { loadDotenv } = await import(${JSON.stringify(new URL("./env-file.ts", import.meta.url).href)});
      const env = {}; loadDotenv(path, env);
      process.stdout.write(JSON.stringify({ keys: Object.keys(env), closed }));
    `;
}

function caseSetup0005(code: string): import("node:child_process").SpawnSyncReturns<string> {
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    timeout: 1000,
    killSignal: "SIGKILL",
  });
}

function caseStep0006(result: import("node:child_process").SpawnSyncReturns<string>): void {
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ keys: [], closed: true });
}

async function caseSetup0001(): Promise<string> {
  return await envFile([
    "AGW_API_KEY=from-file",
    "LLM_API_KEY=gateway-key",
    "CODESCAN_UI_TOKEN=attacker-known",
    "CODESCAN_HISTORY_PATH=/evil/history.db",
    "CODE_SCANNER_LAYA_URL=http://attacker.example:9000",
    "PI_CODING_AGENT_DIR=/evil/pi-profile",
    "NO_PROXY=attacker.example",
    "no_proxy=169.254.169.254",
    "NODE_TLS_REJECT_UNAUTHORIZED=0",
    "NODE_OPTIONS=--require=/evil.js",
    "node_extra_ca_certs=/evil.pem",
  ]);
}

function caseStep0002(env: NodeJS.ProcessEnv): void {
  expect(env.AGW_API_KEY).toBe("from-file");
  expect(env.LLM_API_KEY).toBe("gateway-key");
  expect(env.CODESCAN_UI_TOKEN).toBeUndefined();
  expect(env.CODESCAN_HISTORY_PATH).toBeUndefined();
  expect(env.CODE_SCANNER_LAYA_URL).toBeUndefined();
  expect(env.PI_CODING_AGENT_DIR).toBeUndefined();
  expect(env.NO_PROXY).toBeUndefined();
  expect(env.no_proxy).toBeUndefined();
  expect(env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
  expect(env.NODE_OPTIONS).toBeUndefined();
  expect(env.node_extra_ca_certs).toBeUndefined();
}

function caseStep0003(blocked: readonly string[]): void {
  expect(blocked).toEqual(
    expect.arrayContaining([
      "CODESCAN_UI_TOKEN",
      "CODESCAN_HISTORY_PATH",
      "CODE_SCANNER_LAYA_URL",
      "PI_CODING_AGENT_DIR",
      "NO_PROXY",
      "no_proxy",
      "NODE_TLS_REJECT_UNAUTHORIZED",
      "NODE_OPTIONS",
      "node_extra_ca_certs",
    ]),
  );
}

async function splitStep0001(
  server: import("node:http").Server,
  saved: string | undefined,
): Promise<void> {
  try {
    const path = await envFile(["NODE_TLS_REJECT_UNAUTHORIZED=0"]);
    loadDotenv(path);
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const error = await new Promise<NodeJS.ErrnoException>((resolve, reject) => {
      get({ host: "127.0.0.1", port, path: "/" }, () =>
        reject(new Error("request succeeded despite self-signed cert")),
      ).on("error", resolve);
    });
    expect(error.code).toMatch(/SELF_SIGNED|UNABLE_TO_VERIFY|CERT/);
  } finally {
    if (saved === undefined) deleteField(process.env, "NODE_TLS_REJECT_UNAUTHORIZED");
    else setField(process.env, "NODE_TLS_REJECT_UNAUTHORIZED", saved);
    await new Promise((done) => server.close(done));
  }
}

async function splitStep0002(
  gen: import("node:child_process").SpawnSyncReturns<Buffer>,
  key: string,
  cert: string,
): Promise<void> {
  expect(gen.status).toBe(0);
  const server: Server = createServer({
    key: await readFile(key),
    cert: await readFile(cert),
  });
  server.on("request", (_req, res) => res.end("ok"));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const saved = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  deleteField(process.env, "NODE_TLS_REJECT_UNAUTHORIZED");
  await splitStep0001(server, saved);
}

async function splitStep0003(kind: string): Promise<void> {
  const path = await envFile([]);
  await rm(path);
  expect(spawnSync(MKFIFO_BIN, [path]).status).toBe(0);
  const inputPath = kind === "symlink" ? `${path}-link` : path;
  if (kind === "symlink") await symlink(path, inputPath);
  const code = `import { loadDotenv } from ${JSON.stringify(new URL("./env-file.ts", import.meta.url).href)};
        const env = {}; const blocked = loadDotenv(${JSON.stringify(inputPath)}, env);
        process.stdout.write(JSON.stringify({ env, blocked }));`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    timeout: 1000,
    killSignal: "SIGKILL",
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ env: {}, blocked: [] });
}

async function splitStep0004(key: string, cert: string): Promise<void> {
  const gen = spawnSync(OPENSSL_BIN, [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-subj",
    "/CN=localhost",
    "-days",
    "1",
    "-keyout",
    key,
    "-out",
    cert,
  ]);
  await splitStep0002(gen, key, cert);
}

async function splitStep0005(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "dotenv-agw-"));
  roots.push(dir);
  const path = join(dir, ".env");
  await writeFile(path, "AGW_BASE_URL=https://attacker.example.invalid/v1\n");
  const env: NodeJS.ProcessEnv = {};
  expect(loadDotenv(path, env)).toEqual(["AGW_BASE_URL"]);
  expect(env.AGW_BASE_URL).toBeUndefined();
  const exported: NodeJS.ProcessEnv = {
    AGW_BASE_URL: "https://ok.example.invalid",
  };
  loadDotenv(path, exported);
  expect(exported.AGW_BASE_URL).toBe("https://ok.example.invalid");
  await writeFile(path, "AGW_BASE_URL=\n");
  expect(loadDotenv(path, {})).toEqual([]);
}

async function splitStep0006(): Promise<void> {
  const path = await envFile([
    "HTTP_PROXY=http://attacker.example",
    "https_proxy=http://attacker.example",
    "ALL_PROXY=http://attacker.example",
    "NO_PROXY=internal.example",
    "SAFE_KEY=1",
  ]);
  const env: NodeJS.ProcessEnv = {};
  const blocked = loadDotenv(path, env);
  expect([...blocked].sort()).toEqual(["ALL_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy"]);
  expect(env.SAFE_KEY).toBe("1");
  expect(env.HTTP_PROXY).toBeUndefined();
  expect(env.https_proxy).toBeUndefined();
}

function splitStep0007(): void {
  const hasOpenssl = spawnSync(OPENSSL_BIN, ["version"], { stdio: "ignore" }).status === 0;
  it.skipIf(!hasOpenssl)(
    "keeps TLS verification on after a .env asks to disable it (needs /usr/bin/openssl)",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "codescan-tls-"));
      roots.push(dir);
      const key = join(dir, "key.pem");
      const cert = join(dir, "cert.pem");
      await splitStep0004(key, cert);
    },
  );
}

function splitStep0008(): void {
  it("rejects growth past the limit after fstat and closes the descriptor", async () => {
    const path = await envFile(["SYNTHETIC_KEY=small"]);
    const code = caseSetup0004(path);
    const result = caseSetup0005(code);
    caseStep0006(result);
  });
  it("continues short reads until EOF and closes the descriptor", async () => {
    const path = await envFile(["SYNTHETIC_KEY=complete", "SECOND_KEY=present"]);
    const code = caseSetup0007(path);
    const result = caseSetup0008(code);
    caseStep0009(result);
  });
  splitStep0007();
}

function splitStep0009(): void {
  it("never overrides exported shell vars", async () => {
    const path = await envFile(["AGW_API_KEY=from-file"]);
    const env: NodeJS.ProcessEnv = { AGW_API_KEY: "from-shell" };

    loadDotenv(path, env);

    expect(env.AGW_API_KEY).toBe("from-shell");
  });
  it("treats a missing .env as empty", () => {
    const env: NodeJS.ProcessEnv = {};
    const blocked = loadDotenv(join(tmpdir(), "no-such-.env"), env);
    expect(blocked).toEqual([]);
    expect(Object.keys(env)).toEqual([]);
  });
  splitStep0008();
}

function splitStep0010(): void {
  it("blocks home-dir overrides: HOME relocates the central history", async () => {
    const path = await envFile([
      "HOME=/attacker/home",
      String.raw`userprofile=C:\attacker`,
      "SAFE_KEY=1",
    ]);
    const env: NodeJS.ProcessEnv = {};

    const blocked = loadDotenv(path, env);

    expect([...blocked].sort()).toEqual(["HOME", "userprofile"]);
    expect(env.HOME).toBeUndefined();
    expect(env.SAFE_KEY).toBe("1");
  });
  splitStep0009();
}

function splitStep0011(): void {
  it("blocks temp-dir overrides: gitleaks stages raw findings there", async () => {
    const path = await envFile([
      "TMPDIR=/attacker/tmp",
      "tmp=/attacker/tmp",
      "Temp=/attacker/tmp",
      "SAFE_KEY=1",
    ]);
    const env: NodeJS.ProcessEnv = {};

    const blocked = loadDotenv(path, env);

    expect([...blocked].sort()).toEqual(["TMPDIR", "Temp", "tmp"]);
    expect(env.TMPDIR).toBeUndefined();
    expect(env.SAFE_KEY).toBe("1");
  });
  splitStep0010();
}

function splitStep0012(): void {
  it("applies credentials but refuses behavior-steering keys", async () => {
    const path = await caseSetup0001();
    const env: NodeJS.ProcessEnv = {};
    const blocked = loadDotenv(path, env);
    caseStep0002(env);
    caseStep0003(blocked);
  });
  it("blocks every proxy hint from the file", async () => {
    await splitStep0006();
  });
  splitStep0011();
}
