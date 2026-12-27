import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { markLiveTempDir } from "@codescan/detectors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ioOf } from "./exit-code/exit-code-test/scan-outcome.fixture.js";
import { clearStopRequest, isStopRequested, STOP_SIGNALS } from "./exit-code/exit-codes.js";
import { main } from "./main.js";
import { nodeIo } from "./process/io.js";
import {
  createMutableArray,
  createMutableMap,
  type MutableArray,
} from "./state/mutable-collections.js";

const freePort = (): Promise<number> =>
  new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once("error", rejectPort);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => {
        resolvePort(port);
      });
    });
  });

const spyStdout = (chunks: MutableArray<string>) =>
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  });

const spyStderr = (chunks: MutableArray<string>) =>
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  });

const healthOf = (port: number, token?: string): Promise<{ ok: boolean }> => {
  const query = token === undefined ? "" : `?token=${token}`;
  const url = `http://127.0.0.1:${String(port)}/api/health${query}`;
  return fetch(url).then((res) => res.json() as Promise<{ ok: boolean }>);
};

const requestWithBrowserConfig = (url: string, tmp: string): Promise<Response> =>
  fetch(`${url}/api/scans?config=browser.json`, {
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

const invalidScanStart = (port: number, token: string | undefined): Promise<Response> =>
  fetch(`http://127.0.0.1:${String(port)}/api/scans?token=${token ?? ""}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-codescan-request": "1",
      origin: `http://127.0.0.1:${String(port)}`,
    },
    body: "{}",
  });

type Listener = (...args: unknown[]) => void;

const restoreSignalListeners = (
  signal: (typeof STOP_SIGNALS)[number],
  listeners: readonly Listener[],
): void => {
  process.removeAllListeners(signal);
  listeners.forEach((listener) => {
    process.on(signal, listener);
  });
};

const useSignalIsolation = (): void => {
  // Each ui start arms stop-signal listeners that outlive the test; keep
  // every test independent of the ones before it.
  const saved = createMutableMap<(typeof STOP_SIGNALS)[number], Listener[]>();
  beforeEach(() => {
    STOP_SIGNALS.forEach((signal) => {
      saved.set(signal, process.listeners(signal) as Listener[]);
      process.removeAllListeners(signal);
    });
  });
  afterEach(() => {
    STOP_SIGNALS.forEach((signal) => {
      restoreSignalListeners(signal, saved.get(signal) ?? []);
    });
    clearStopRequest();
  });
};

describe("main: exit codes help and version", () => {
  it("--help prints usage and exits 0", async () => {
    const io = ioOf();
    expect(await main(["--help"], io)).toBe(0);
    expect(io.stdout.join("")).toContain("Usage:");
    expect(io.stdout.join("")).toMatch(
      /files over\s+1 MiB skip all checks except Gitleaks by default/u,
    );
  });

  it("--version prints the package version and exits 0", async () => {
    const io = ioOf();
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(await main(["--version"], io)).toBe(0);
    expect(io.stdout.join("")).toBe(`${pkg.version}\n`);
  });
});

describe("main: exit codes for bad arguments", () => {
  it("unknown flag → usage on stderr + exit 2", async () => {
    const io = ioOf();
    expect(await main(["scan", ".", "--bogus"], io)).toBe(2);
    expect(io.stderr.join("")).toContain("--bogus");
    expect(io.stderr.join("")).toContain("Usage:");
  });

  it("unknown command → exit 2", async () => {
    const io = ioOf();
    expect(await main(["bogus"], io)).toBe(2);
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
});

describe("main: exit codes for infra failures", () => {
  it("infra failure (unreadable --names-file) → concise stderr + exit 2, no stack", async () => {
    const io = ioOf();
    const code = await main(["scan", "/tmp", "--names-file", "/nonexistent-roster-xyz.txt"], io);
    expect(code).toBe(2);
    const stderr = io.stderr.join("");
    expect(stderr).toContain("ENOENT");
    // A one-line error, not an unhandled rejection with a stack.
    expect(stderr).not.toContain("\n    at ");
  });
});

describe("main: ui command validation", () => {
  useSignalIsolation();

  it("ui with a bad flag → usage + exit 2 before any server starts", async () => {
    const io = ioOf();
    expect(await main(["ui", "--port", "0"], io)).toBe(2);
    expect(io.stderr.join("")).toContain("--port");
    expect(io.stderr.join("")).toContain("Usage:");
  });

  it("ui on an occupied port → concise ui error + exit 2", async () => {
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
  });
});

describe("main: invalid explicit ui config", () => {
  useSignalIsolation();

  it.each([
    [undefined, "config file not found"],
    ["{", "not valid JSON"],
    ['{"maxFileBytes":0}', "maxFileBytes"],
  ])("rejects an invalid explicit config before opening history (%s)", async (text, expected) => {
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-invalid-config-"));
    const port = await freePort();
    const configPath = join(tmp, "operator.json");
    const historyPath = join(tmp, "history.db");
    try {
      if (text !== undefined) await writeFile(configPath, text);
      const io = ioOf({ CODESCAN_HISTORY_PATH: historyPath });
      const code = await main(["ui", "--port", String(port), "--config", configPath], io);
      expect(code).toBe(2);
      expect(io.stderr.join("")).toContain(expected);
      expect(existsSync(historyPath)).toBe(false);
    } finally {
      process.emit("SIGINT");
      await vi.waitFor(async () => {
        await expect(fetch(`http://127.0.0.1:${String(port)}/api/health`)).rejects.toThrow();
      });
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("main: ui uses the argv config path", () => {
  useSignalIsolation();

  it("uses the argv file even when the HTTP client supplies a different config path", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-config-"));
    const port = await freePort();
    const url = `http://127.0.0.1:${String(port)}`;
    const configPath = join(tmp, "operator.json");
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
      const response = await requestWithBrowserConfig(url, tmp);
      expect(await response.text()).toContain("missing: apiKeyEnv, modelId");
    } finally {
      process.emit("SIGINT");
      await vi.waitFor(async () => {
        await expect(fetch(url)).rejects.toThrow();
      });
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("main: ui graceful shutdown", () => {
  useSignalIsolation();

  it("ui stops serving after SIGINT", async () => {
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
  });
});

describe("main: ui terminal hangup", () => {
  useSignalIsolation();

  it("ui stops serving after SIGHUP (closed terminal)", async () => {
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
  });
});

describe("main: ui forced shutdown", () => {
  useSignalIsolation();

  it("ui: a second stop signal drops the live gitleaks dirs before exiting", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
    const liveDir = await mkdtemp(join(tmpdir(), "codescan-live-"));
    markLiveTempDir(liveDir);
    const exits = createMutableArray<{ code: number | undefined; dirExisted: boolean }>();
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      exits.push({ code, dirExisted: existsSync(liveDir) });
    }) as typeof process.exit);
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
  });
});

describe("main: ui loopback token gate", () => {
  useSignalIsolation();

  it("ui binds loopback, prints the token URL and serves /api/health", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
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
      const health = await healthOf(port, token);
      expect(health.ok).toBe(true);
      const invalidStart = await invalidScanStart(port, token);
      expect(invalidStart.status).toBe(422);
      expect(await invalidStart.json()).toMatchObject({
        error: { code: "invalid-request" },
      });
      // The server keeps the process alive; the test worker exits with it.
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("main: ui --no-auth", () => {
  useSignalIsolation();

  it("ui --no-auth disables the token gate explicitly", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
    try {
      const io = ioOf({ CODESCAN_HISTORY_PATH: join(tmp, "history.db") });
      const code = await main(["ui", "--port", String(port), "--no-auth"], io);
      expect(code).toBe(0);
      expect(io.stdout.join("")).not.toContain("token=");
      const health = await healthOf(port);
      expect(health.ok).toBe(true);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("main: ui environment token", () => {
  useSignalIsolation();

  it("ui with CODESCAN_UI_TOKEN uses it without printing the secret", async () => {
    const port = await freePort();
    const tmp = await mkdtemp(join(tmpdir(), "codescan-ui-main-"));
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
      const health = await healthOf(port, "env-secret-token");
      expect(health.ok).toBe(true);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("main: ui empty environment token", () => {
  useSignalIsolation();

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
});

describe("nodeIo terminal boundary", () => {
  it("out/err strip injected escapes; rawOut passes app-authored codes", () => {
    const esc = String.fromCharCode(0x1b);
    const outChunks = createMutableArray<string>();
    const errChunks = createMutableArray<string>();
    const outSpy = spyStdout(outChunks);
    const errSpy = spyStderr(errChunks);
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
  });
});
