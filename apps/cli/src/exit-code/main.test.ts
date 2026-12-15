import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { markLiveTempDir } from "@codescan/detectors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { main } from "../main.js";
import {
  createMutableArray,
  createMutableMap,
  type MutableArray,
} from "../ui/lifecycle/mutable-collections.js";
import { clearStopRequest, isStopRequested, STOP_SIGNALS } from "./exit-codes.js";
import type { Io } from "./io.js";
import { nodeIo } from "./io.js";

const ioOf = (
  env: NodeJS.ProcessEnv = {},
): Io & {
  readonly stdout: MutableArray<string>;
  readonly stderr: MutableArray<string>;
} => {
  const stdout = createMutableArray<string>();
  const stderr = createMutableArray<string>();
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env,
    isTty: false,
    stdout,
    stderr,
  };
};

const freePort = (): Promise<number> =>
  new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once("error", rejectPort);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });

describe("main: exit codes", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
});

type Listener = (...args: unknown[]) => void;

describe("main: ui command", () => {
  // Each ui start arms stop-signal listeners that outlive the test; keep
  // every test independent of the ones before it.
  const saved = createMutableMap<(typeof STOP_SIGNALS)[number], Listener[]>();
  beforeEach(() => {
    STOP_SIGNALS.forEach((signal) => {
      {
        saved.set(signal, process.listeners(signal) as Listener[]);
        process.removeAllListeners(signal);
      }
    });
  });
  afterEach(() => {
    splitStep0016(saved);
  });

  it("ui with a bad flag → usage + exit 2 before any server starts", async () => {
    const io = ioOf();
    expect(await main(["ui", "--port", "0"], io)).toBe(2);
    expect(io.stderr.join("")).toContain("--port");
    expect(io.stderr.join("")).toContain("Usage:");
  });

  splitStep0015();
});

describe("nodeIo terminal boundary", () => {
  it("out/err strip injected escapes; rawOut passes app-authored codes", () => {
    const esc = String.fromCharCode(0x1b);
    const outChunks = createMutableArray<string>();
    const errChunks = createMutableArray<string>();
    const outSpy = caseSetup0004(outChunks);
    const errSpy = caseSetup0005(errChunks);
    caseStep0006({ esc, outSpy, errSpy, outChunks, errChunks });
  });
});

function caseSetup0004(outChunks: MutableArray<string>): import("vitest").Mock<{
  (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
  (str: Uint8Array | string, encoding?: BufferEncoding, cb?: (err?: Error | null) => void): boolean;
}> {
  return vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    outChunks.push(String(chunk));
    return true;
  });
}

function caseSetup0005(errChunks: MutableArray<string>): import("vitest").Mock<{
  (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
  (str: Uint8Array | string, encoding?: BufferEncoding, cb?: (err?: Error | null) => void): boolean;
}> {
  return vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    errChunks.push(String(chunk));
    return true;
  });
}

function caseStep0006(
  context: Readonly<{
    readonly esc: string;
    readonly outSpy: import("vitest").Mock<{
      (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
      (
        str: Uint8Array | string,
        encoding?: BufferEncoding,
        cb?: (err?: Error | null) => void,
      ): boolean;
    }>;
    readonly errSpy: import("vitest").Mock<{
      (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
      (
        str: Uint8Array | string,
        encoding?: BufferEncoding,
        cb?: (err?: Error | null) => void,
      ): boolean;
    }>;
    readonly outChunks: MutableArray<string>;
    readonly errChunks: MutableArray<string>;
  }>,
): void {
  splitStep0003(context);
}

function caseStep0001(): void {
  it("--help prints usage and exits 0", async () => {
    const io = ioOf();
    expect(await main(["--help"], io)).toBe(0);
    expect(io.stdout.join("")).toContain("Usage:");
  });
  it("--version prints the package version and exits 0", async () => {
    const io = ioOf();
    const pkg = JSON.parse(
      await readFile(new URL("../../package.json", import.meta.url), "utf8"),
    ) as {
      version: string;
    };
    expect(await main(["--version"], io)).toBe(0);
    expect(io.stdout.join("")).toBe(`${pkg.version}\n`);
  });
  it("unknown flag → usage on stderr + exit 2", async () => {
    const io = ioOf();
    expect(await main(["scan", ".", "--bogus"], io)).toBe(2);
    expect(io.stderr.join("")).toContain("--bogus");
    expect(io.stderr.join("")).toContain("Usage:");
  });
}

function caseStep0002(): void {
  it("unknown command → exit 2", async () => {
    const io = ioOf();
    expect(await main(["frobnicate"], io)).toBe(2);
  });
  it("deferred --judge option → usage + exit 2", async () => {
    const io = ioOf();
    const code = await main(["scan", "/tmp", "--judge", "jev"], io);
    expect(code).toBe(2);
    expect(io.stderr.join("")).toContain("--judge");
    expect(io.stderr.join("")).toContain("Usage:");
  });
  it("--streams with an undeclared name → exit 2 naming it", async () => {
    const io = ioOf();
    const code = await main(["scan", "/tmp", "--streams", "nope"], io);
    expect(code).toBe(2);
    expect(io.stderr.join("")).toContain('"nope"');
  });
}

function caseStep0003(): void {
  it("infra failure (unreadable --names-file) → concise stderr + exit 2, no stack", async () => {
    const io = ioOf();
    const code = await main(["scan", "/tmp", "--names-file", "/nonexistent-roster-xyz.txt"], io);
    expect(code).toBe(2);
    const stderr = io.stderr.join("");
    expect(stderr).toContain("ENOENT");
    // A one-line error, not an unhandled rejection with a stack.
    expect(stderr).not.toContain("\n    at ");
  });
}

async function splitStep0001(url: string, tmp: string): Promise<void> {
  const response = await fetch(`${url}/api/scans?config=browser.json`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-codescan-request": "1",
      origin: url,
    },
    body: JSON.stringify({
      targetDir: tmp,
      streams: ["pi"],
      configPath: "browser.json",
    }),
  });
  expect(await response.text()).toContain("missing: apiKeyEnv, modelId");
}

async function splitStep0002(port: number, token: string | undefined): Promise<void> {
  const invalidStart = await fetch(
    `http://127.0.0.1:${String(port)}/api/scans?token=${token ?? ""}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-codescan-request": "1",
        origin: `http://127.0.0.1:${String(port)}`,
      },
      body: "{}",
    },
  );
  expect(invalidStart.status).toBe(422);
  expect(await invalidStart.json()).toMatchObject({
    error: { code: "invalid-request" },
  });
}

function splitStep0003(
  context: Readonly<{
    readonly esc: string;
    readonly outSpy: import("vitest").Mock<{
      (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
      (
        str: Uint8Array | string,
        encoding?: BufferEncoding,
        cb?: (err?: Error | null) => void,
      ): boolean;
    }>;
    readonly errSpy: import("vitest").Mock<{
      (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
      (
        str: Uint8Array | string,
        encoding?: BufferEncoding,
        cb?: (err?: Error | null) => void,
      ): boolean;
    }>;
    readonly outChunks: MutableArray<string>;
    readonly errChunks: MutableArray<string>;
  }>,
): void {
  splitStep0017(context);
}

function splitStep0004(): void {
  it("treats an empty CODESCAN_UI_TOKEN as unset and still gates", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-"));
    const port = await freePort();
    try {
      const io = ioOf({
        CODESCAN_HISTORY_PATH: join(tmp, "history.db"),
        CODESCAN_UI_TOKEN: "",
      });
      const code = await main(["ui", "--port", String(port)], io);
      expect(code).toBe(0);
      // An empty env var must not silently disable the gate — a fresh
      // token is generated and printed instead.
      const token = /token=([0-9a-f-]{36})/.exec(io.stdout.join(""))?.[1];
      expect(token).toBeDefined();
      const denied = await fetch(`http://127.0.0.1:${String(port)}/api/health`);
      expect(denied.status).toBe(403);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}

interface SplitStep0005Context {
  readonly tmp: string;
  readonly configPath: string;
  readonly port: number;
  readonly url: string;
}
async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { tmp, configPath, port, url } = splitContext;
  try {
    execFileSync("/usr/bin/git", ["init", "--quiet", tmp]);
    await writeFile(configPath, JSON.stringify({ pi: { providerId: "fixture" } }));
    const io = ioOf({
      PATH: "/usr/bin:/bin",
      CODESCAN_HISTORY_PATH: join(tmp, "history.db"),
    });
    expect(
      await main(["ui", "--port", String(port), "--config", configPath, "--no-auth"], io),
    ).toBe(0);
    await splitStep0001(url, tmp);
  } finally {
    process.emit("SIGINT");
    await vi.waitFor(async () => {
      await expect(fetch(url)).rejects.toThrow();
    });
    await rm(tmp, { recursive: true, force: true });
  }
}

async function splitStep0006(tmp: string, port: number): Promise<void> {
  try {
    const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
    const code = await main(["ui", "--port", String(port)], io);
    expect(code).toBe(0);
    const line = io.stdout.join("");
    expect(line).toContain(`http://127.0.0.1:${String(port)}/`);
    // Default token mode: the printed URL carries the bootstrap token
    // and unauthenticated requests are denied.
    const token = /[?&]token=([^\s]+)/.exec(line)?.[1];
    expect(token).toBeDefined();
    const denied = await fetch(`http://127.0.0.1:${String(port)}/api/health`);
    expect(denied.status).toBe(403);
    const health = await fetch(
      `http://127.0.0.1:${String(port)}/api/health?token=${token ?? ""}`,
    ).then((res) => res.json() as Promise<{ ok: boolean }>);
    expect(health.ok).toBe(true);
    await splitStep0002(port, token);
    // The server keeps the process alive; the test worker exits with it.
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function splitStep0007(tmp: string, port: number): Promise<void> {
  try {
    const io = ioOf({
      CODESCAN_HISTORY_PATH: join(tmp, "history.db"),
      CODESCAN_UI_TOKEN: "env-secret-token",
    });
    const code = await main(["ui", "--port", String(port)], io);
    expect(code).toBe(0);
    // The env token is an operator credential — never echoed to stdout.
    expect(io.stdout.join("")).not.toContain("env-secret-token");
    const denied = await fetch(`http://127.0.0.1:${String(port)}/api/health`);
    expect(denied.status).toBe(403);
    const health = await fetch(
      `http://127.0.0.1:${String(port)}/api/health?token=env-secret-token`,
    ).then((res) => res.json() as Promise<{ ok: boolean }>);
    expect(health.ok).toBe(true);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function splitStep0008(): Promise<void> {
  const blocker = createServer();
  await new Promise<void>((resolveListen) => blocker.listen(0, "127.0.0.1", resolveListen));
  const address = blocker.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
  try {
    const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
    const code = await main(["ui", "--port", String(port)], io);
    expect(code).toBe(2);
    expect(io.stderr.join("")).toContain("already in use");
  } finally {
    blocker.close();
    await rm(tmp, { recursive: true, force: true });
  }
}

async function splitStep0009(): Promise<void> {
  const port = await freePort();
  const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
  try {
    const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
    expect(await main(["ui", "--port", String(port), "--no-auth"], io)).toBe(0);
    const url = `http://127.0.0.1:${String(port)}/api/health`;
    expect((await fetch(url)).status).toBe(200);
    process.emit("SIGINT");
    await vi.waitFor(async () => {
      await expect(fetch(url)).rejects.toThrow();
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function splitStep0010(): Promise<void> {
  const port = await freePort();
  const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
  try {
    const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
    expect(await main(["ui", "--port", String(port), "--no-auth"], io)).toBe(0);
    const url = `http://127.0.0.1:${String(port)}/api/health`;
    expect((await fetch(url)).status).toBe(200);
    process.emit("SIGHUP");
    await vi.waitFor(async () => {
      await expect(fetch(url)).rejects.toThrow();
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

interface SplitStep0011Context {
  readonly tmp: string;
  readonly port: number;
  readonly exits: MutableArray<{ code: number | undefined; dirExisted: boolean }>;
  readonly liveDir: string;
  readonly exit: import("vitest").Mock<(code?: number | string | null) => never>;
}
async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { tmp, port, exits, liveDir, exit } = splitContext;
  try {
    const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
    expect(await main(["ui", "--port", String(port), "--no-auth"], io)).toBe(0);
    process.emit("SIGINT");
    // The first signal shuts down gracefully: no exit, dir still there.
    expect(exits).toEqual([]);
    expect(isStopRequested()).toBe(true);
    expect(existsSync(liveDir)).toBe(true);
    process.emit("SIGINT");
    expect(exits).toEqual([{ code: 130, dirExisted: false }]);
  } finally {
    exit.mockRestore();
    await rm(liveDir, { recursive: true, force: true });
    await rm(tmp, { recursive: true, force: true });
  }
}

async function splitStep0012(): Promise<void> {
  const port = await freePort();
  const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
  try {
    const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
    const code = await main(["ui", "--port", String(port), "--no-auth"], io);
    expect(code).toBe(0);
    expect(io.stdout.join("")).not.toContain("token=");
    const health = await fetch(`http://127.0.0.1:${String(port)}/api/health`).then(
      (res) => res.json() as Promise<{ ok: boolean }>,
    );
    expect(health.ok).toBe(true);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

function splitStep0013(): void {
  it("ui binds loopback, prints the token URL and serves /api/health", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
    await splitStep0006(tmp, port);
  });
  it("ui --no-auth disables the token gate explicitly", async () => {
    await splitStep0012();
  });
  it("ui with CODESCAN_UI_TOKEN uses it without printing the secret", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
    await splitStep0007(tmp, port);
  });
  splitStep0004();
}

function splitStep0014(): void {
  it("ui stops serving after SIGHUP (closed terminal)", async () => {
    await splitStep0010();
  });
  it("ui: a second stop signal drops the live gitleaks dirs before exiting", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
    const liveDir = await mkdtemp(join(tmpdir(), "codescan-live-"));
    markLiveTempDir(liveDir);
    const exits = createMutableArray<{ code: number | undefined; dirExisted: boolean }>();
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      exits.push({ code, dirExisted: existsSync(liveDir) });
    }) as typeof process.exit);
    await splitStep0011({ tmp, port, exits, liveDir, exit });
  });
  splitStep0013();
}

function splitStep0015(): void {
  it("uses the argv file even when the HTTP client supplies a different config path", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-config-"));
    const port = await freePort();
    const url = `http://127.0.0.1:${String(port)}`;
    const configPath = join(tmp, "operator.json");
    await splitStep0005({ tmp, configPath, port, url });
  });
  it("ui on an occupied port → concise ui error + exit 2", async () => {
    await splitStep0008();
  });
  it("ui stops serving after SIGINT", async () => {
    await splitStep0009();
  });
  splitStep0014();
}

function splitStep0016(
  saved: import("../ui/lifecycle/mutable-collections.js").MutableMap<
    "SIGINT" | "SIGTERM" | "SIGHUP",
    Listener[]
  >,
): void {
  STOP_SIGNALS.forEach((signal) => {
    {
      process.removeAllListeners(signal);
      (saved.get(signal) ?? []).forEach((listener) => {
        {
          process.on(signal, listener);
        }
      });
    }
  });
  clearStopRequest();
}

function splitStep0017(context: SplitType0001): void {
  const { esc, outSpy, errSpy, outChunks, errChunks } = context;
  try {
    nodeIo.out(`scan ${esc}]8;;https://evil${esc}\\link${esc}[2J\n`);
    nodeIo.err(`boom\r${esc}[Kforged\n`);
    nodeIo.rawOut?.(`\r${esc}[K[scan] 1/2\n`);
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
  expect(outChunks[0]).toBe("scan link\n");
  expect(errChunks[0]).toBe("boomforged\n");
  expect(outChunks[1]).toBe(`\r${esc}[K[scan] 1/2\n`);
}

type SplitType0001 = Readonly<{
  readonly esc: string;
  readonly outSpy: import("vitest").Mock<{
    (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
    (
      str: Uint8Array | string,
      encoding?: BufferEncoding,
      cb?: (err?: Error | null) => void,
    ): boolean;
  }>;
  readonly errSpy: import("vitest").Mock<{
    (buffer: Uint8Array | string, cb?: (err?: Error | null) => void): boolean;
    (
      str: Uint8Array | string,
      encoding?: BufferEncoding,
      cb?: (err?: Error | null) => void,
    ): boolean;
  }>;
  readonly outChunks: MutableArray<string>;
  readonly errChunks: MutableArray<string>;
}>;
