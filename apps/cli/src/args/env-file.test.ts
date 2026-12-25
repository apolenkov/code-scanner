import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, get, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createMutableArray } from "../state/mutable-collections.js";
import { deleteField, setField } from "../test-utils/scan/mutable-fixture.js";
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

const runNodeScript = (code: string): SpawnSyncReturns<string> =>
  spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    timeout: 1000,
    killSignal: "SIGKILL",
  });

const hasOpenssl = spawnSync(OPENSSL_BIN, ["version"], { stdio: "ignore" }).status === 0;

interface LoadedCredentials {
  readonly env: NodeJS.ProcessEnv;
  readonly blocked: readonly string[];
}

const loadCredentialsFixture = async (): Promise<LoadedCredentials> => {
  const path = await envFile([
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
  const env: NodeJS.ProcessEnv = {};
  const blocked = loadDotenv(path, env);
  return { env, blocked };
};

const generateSelfSignedCert = (key: string, cert: string): SpawnSyncReturns<Buffer> =>
  spawnSync(OPENSSL_BIN, [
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

const startTlsServer = async (key: string, cert: string): Promise<Server> => {
  const server: Server = createServer({
    key: await readFile(key),
    cert: await readFile(cert),
  });
  server.on("request", (_req, res) => res.end("ok"));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return server;
};

const expectSelfSignedRequestError = async (server: Server): Promise<void> => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const error = await new Promise<NodeJS.ErrnoException>((resolve, reject) => {
    get({ host: "127.0.0.1", port, path: "/" }, () => {
      reject(new Error("request succeeded despite self-signed cert"));
    }).on("error", resolve);
  });
  expect(error.code).toMatch(/SELF_SIGNED|UNABLE_TO_VERIFY|CERT/);
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("loadDotenv — AGW base URL", () => {
  it("refuses AGW_BASE_URL from .env and keeps the exported value", async () => {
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
  });
});

describe("loadDotenv — regular files", () => {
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

  it("treats a missing .env as empty", () => {
    const env: NodeJS.ProcessEnv = {};
    const blocked = loadDotenv(join(tmpdir(), "no-such-.env"), env);
    expect(blocked).toEqual([]);
    expect(Object.keys(env)).toEqual([]);
  });
});

describe("loadDotenv — non-regular files", () => {
  it.skipIf(!existsSync(MKFIFO_BIN)).each(["direct", "symlink"])(
    "returns without blocking on a %s FIFO with no writer",
    async (kind) => {
      const path = await envFile([]);
      await rm(path);
      expect(spawnSync(MKFIFO_BIN, [path]).status).toBe(0);
      const inputPath = kind === "symlink" ? `${path}-link` : path;
      if (kind === "symlink") await symlink(path, inputPath);
      const code = `import { loadDotenv } from ${JSON.stringify(new URL("./env-file.ts", import.meta.url).href)};
        const env = {}; const blocked = loadDotenv(${JSON.stringify(inputPath)}, env);
        process.stdout.write(JSON.stringify({ env, blocked }));`;
      // The deadline kills only this child if an unsafe synchronous open blocks.
      const result = runNodeScript(code);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ env: {}, blocked: [] });
    },
  );
});

describe("loadDotenv — credential keys", () => {
  it("applies credential keys from the file", async () => {
    const { env } = await loadCredentialsFixture();
    expect(env.AGW_API_KEY).toBe("from-file");
    expect(env.LLM_API_KEY).toBe("gateway-key");
  });
});

describe("loadDotenv — behavior-steering keys", () => {
  it("refuses behavior-steering keys from the file", async () => {
    const { env, blocked } = await loadCredentialsFixture();
    expect(env.CODESCAN_UI_TOKEN).toBeUndefined();
    expect(env.CODESCAN_HISTORY_PATH).toBeUndefined();
    expect(env.CODE_SCANNER_LAYA_URL).toBeUndefined();
    expect(env.PI_CODING_AGENT_DIR).toBeUndefined();
    expect(env.NO_PROXY).toBeUndefined();
    expect(env.no_proxy).toBeUndefined();
    expect(env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.node_extra_ca_certs).toBeUndefined();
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
  });
});

describe("loadDotenv — proxy hints", () => {
  it("blocks every proxy hint from the file", async () => {
    const path = await envFile([
      "HTTP_PROXY=http://attacker.example",
      "https_proxy=http://attacker.example",
      "ALL_PROXY=http://attacker.example",
      "NO_PROXY=internal.example",
      "SAFE_KEY=1",
    ]);
    const env: NodeJS.ProcessEnv = {};

    const blocked = loadDotenv(path, env);

    // A checked-out .env must not be able to steer credential-bearing egress.
    expect([...blocked].sort((a, b) => a.localeCompare(b))).toEqual([
      "ALL_PROXY",
      "HTTP_PROXY",
      "https_proxy",
      "NO_PROXY",
    ]);
    expect(env.SAFE_KEY).toBe("1");
    expect(env.HTTP_PROXY).toBeUndefined();
    expect(env.https_proxy).toBeUndefined();
  });
});

describe("loadDotenv — filesystem overrides", () => {
  it("blocks temp-dir overrides: gitleaks stages raw findings there", async () => {
    const path = await envFile([
      "TMPDIR=/attacker/tmp",
      "tmp=/attacker/tmp",
      "Temp=/attacker/tmp",
      "SAFE_KEY=1",
    ]);
    const env: NodeJS.ProcessEnv = {};

    const blocked = loadDotenv(path, env);

    expect([...blocked].sort((a, b) => a.localeCompare(b))).toEqual(["Temp", "tmp", "TMPDIR"]);
    expect(env.TMPDIR).toBeUndefined();
    expect(env.SAFE_KEY).toBe("1");
  });

  it("blocks home-dir overrides: HOME relocates the central history", async () => {
    const path = await envFile([
      "HOME=/attacker/home",
      String.raw`userprofile=C:\attacker`,
      "SAFE_KEY=1",
    ]);
    const env: NodeJS.ProcessEnv = {};

    const blocked = loadDotenv(path, env);

    expect([...blocked].sort((a, b) => a.localeCompare(b))).toEqual(["HOME", "userprofile"]);
    expect(env.HOME).toBeUndefined();
    expect(env.SAFE_KEY).toBe("1");
  });
});

describe("loadDotenv — exported shell vars", () => {
  it("never overrides exported shell vars", async () => {
    const path = await envFile(["AGW_API_KEY=from-file"]);
    const env: NodeJS.ProcessEnv = { AGW_API_KEY: "from-shell" };

    loadDotenv(path, env);

    expect(env.AGW_API_KEY).toBe("from-shell");
  });
});

describe("loadDotenv — growth during read", () => {
  it("rejects growth past the limit after fstat and closes the descriptor", async () => {
    const path = await envFile(["SYNTHETIC_KEY=small"]);
    const code = `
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
    const result = runNodeScript(code);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ keys: [], closed: true });
  });
});

describe("loadDotenv — short reads", () => {
  it("continues short reads until EOF and closes the descriptor", async () => {
    const path = await envFile(["SYNTHETIC_KEY=complete", "SECOND_KEY=present"]);
    const code = `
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
    const result = runNodeScript(code);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      env: { SYNTHETIC_KEY: "complete", SECOND_KEY: "present" },
      closed: true,
    });
  });
});

describe("loadDotenv — TLS verification", () => {
  it.skipIf(!hasOpenssl)(
    "keeps TLS verification on after a .env asks to disable it (needs /usr/bin/openssl)",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "codescan-tls-"));
      roots.push(dir);
      const key = join(dir, "key.pem");
      const cert = join(dir, "cert.pem");
      const gen = generateSelfSignedCert(key, cert);
      expect(gen.status).toBe(0);
      const server = await startTlsServer(key, cert);
      const saved = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      deleteField(process.env, "NODE_TLS_REJECT_UNAUTHORIZED");
      try {
        const path = await envFile(["NODE_TLS_REJECT_UNAUTHORIZED=0"]);
        loadDotenv(path);
        expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
        await expectSelfSignedRequestError(server);
      } finally {
        if (saved === undefined) deleteField(process.env, "NODE_TLS_REJECT_UNAUTHORIZED");
        else setField(process.env, "NODE_TLS_REJECT_UNAUTHORIZED", saved);
        await new Promise((done) => server.close(done));
      }
    },
  );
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
    expect([...blocked].sort((a, b) => a.localeCompare(b))).toEqual([
      "Code_Scanner_out",
      "codescan_streams",
      "node_options",
      "pi_coding_agent_dir",
    ]);
    expect(env.SAFE_KEY).toBe("1");
    expect(env.codescan_streams).toBeUndefined();
  });
});
