import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PiChildLike, PiSpawnOptions } from "./pi.adapter.js";
import {
  loadPiProfile,
  piBatchSkillPath,
  piProcessEnv,
  piProfileDir,
  piSkillPath,
  piSpawnArgs,
  prepareEphemeralProfile,
  removeEphemeralProfile,
  runPiProcess,
} from "./pi.adapter.js";
import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";

// fs/promises seam for failure injection: the mock delegates everything
// to the real module except `writeFile`, which a test can force to fail.
const fsPromisesMock = vi.hoisted(() => ({
  writeFileFail: false,
  writeFileTargets: [] as string[],
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...mod,
    writeFile: (
      path: Parameters<typeof mod.writeFile>[0],
      data: Parameters<typeof mod.writeFile>[1],
    ) => {
      fsPromisesMock.writeFileTargets.push(
        typeof path === "string" ? path : "unknown",
      );
      return fsPromisesMock.writeFileFail
        ? Promise.reject(new Error("write failed"))
        : mod.writeFile(path, data);
    },
  };
});

class FakeChild extends EventEmitter implements PiChildLike {
  readonly stdinBuf: string[] = [];
  readonly kills: string[] = [];
  stdin = {
    write: (chunk: string) => {
      this.stdinBuf.push(chunk);
    },
    end: () => undefined,
  };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.kills.push(signal);
    return true;
  }
  finish(code: number, stdout = "", stderr = ""): void {
    if (stdout.length > 0) this.stdout.emit("data", Buffer.from(stdout));
    if (stderr.length > 0) this.stderr.emit("data", Buffer.from(stderr));
    this.emit("close", code, null);
  }
}

// runPiProcess passes argv through verbatim; any real argv serves as a probe.
const PI_SPAWN_ARGS = piSpawnArgs("/skills/probe/SKILL.md");

const opts = (over: Partial<PiSpawnOptions> = {}): PiSpawnOptions => ({
  args: PI_SPAWN_ARGS,
  env: { PATH: "/bin" },
  input: "file text",
  timeoutMs: 50,
  killGraceMs: 10,
  maxOutputBytes: 1024,
  ...over,
});

describe("runPiProcess", () => {
  it("success: stdin receives input, close 0 → stdout", async () => {
    const child = new FakeChild();
    const spawn = vi.fn(() => child);
    const promise = runPiProcess(opts(), spawn);
    expect(child.stdinBuf.join("")).toBe("file text");
    child.finish(0, '{"type":"message_end"}');
    await expect(promise).resolves.toMatchObject({
      stdout: '{"type":"message_end"}',
    });
    expect(spawn).toHaveBeenCalledWith(
      "pi",
      PI_SPAWN_ARGS,
      expect.objectContaining({ env: { PATH: "/bin" } }),
    );
  });

  it("exit code ≠0 → pi-exit", async () => {
    const child = new FakeChild();
    const promise = runPiProcess(opts(), () => child);
    child.finish(1, "", "boom");
    await expect(promise).rejects.toMatchObject({ code: "pi-exit" });
  });

  it("timeout → SIGTERM then SIGKILL, code pi-timeout", async () => {
    const child = new FakeChild();
    const promise = runPiProcess(
      opts({ timeoutMs: 20, killGraceMs: 15 }),
      () => child,
    );
    await expect(promise).rejects.toMatchObject({ code: "pi-timeout" });
    expect(child.kills).toContain("SIGTERM");
    // SIGKILL is armed by the grace timer — let it fire.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(child.kills).toContain("SIGKILL");
  });

  it("timeout settles only after the process closes", async () => {
    const child = new FakeChild();
    const settled = vi.fn();
    const promise = runPiProcess(
      opts({ timeoutMs: 10, killGraceMs: 1000 }),
      () => child,
    ).catch((error: unknown) => {
      settled();
      return error;
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(child.kills).toEqual(["SIGTERM"]);
    expect(settled).not.toHaveBeenCalled();
    child.emit("close", null, "SIGTERM");
    await expect(promise).resolves.toMatchObject({ code: "pi-timeout" });
  });

  it("kills the child when its stdin cannot be written", async () => {
    const child = new FakeChild();
    child.stdin.write = () => {
      throw new Error("EPIPE");
    };
    child.kill = (signal?: NodeJS.Signals) => {
      child.kills.push(signal ?? "SIGTERM");
      queueMicrotask(() => child.emit("close", null, signal));
      return true;
    };
    const promise = runPiProcess(opts(), () => child);

    // The child never received its input: fail() disarms the deadline, so
    // the failure path itself has to terminate it.
    await expect(promise).rejects.toMatchObject({ code: "pi-spawn-failed" });
    expect(child.kills).toContain("SIGKILL");
  });

  it("spawn error → pi-spawn-failed", async () => {
    const child = new FakeChild();
    const promise = runPiProcess(opts(), () => child);
    child.emit("error", new Error("ENOENT"));
    await expect(promise).rejects.toMatchObject({ code: "pi-spawn-failed" });
  });

  it("stdout overflow → pi-output-overflow + kill", async () => {
    const child = new FakeChild();
    const promise = runPiProcess(opts({ maxOutputBytes: 8 }), () => child);
    child.stdout.emit("data", Buffer.from("0123456789"));
    await expect(promise).rejects.toMatchObject({
      code: "pi-output-overflow",
    });
    expect(child.kills).toContain("SIGKILL");
  });

  it("a pre-aborted signal → pi-timeout before spawn", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = vi.fn(() => new FakeChild());
    await expect(
      runPiProcess(opts({ signal: controller.signal }), spawn),
    ).rejects.toMatchObject({ code: "pi-timeout" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("an abort landing during spawn kills only after stdin is fed", async () => {
    const controller = new AbortController();
    const child = new FakeChild();
    const log: string[] = [];
    child.stdin.write = () => {
      log.push("write");
    };
    child.kill = () => {
      log.push("kill");
      return true;
    };
    const promise = runPiProcess(opts({ signal: controller.signal }), () => {
      controller.abort();
      return child;
    });
    await expect(promise).rejects.toMatchObject({ code: "pi-timeout" });
    expect(log).toEqual(["write", "kill"]);
  });

  it("timeout and overflow messages name pi and the stream", async () => {
    const slow = new FakeChild();
    await expect(
      runPiProcess(opts({ timeoutMs: 20, killGraceMs: 5 }), () => slow),
    ).rejects.toMatchObject({
      code: "pi-timeout",
      message: "pi exceeded 20 ms",
    });
    const loud = new FakeChild();
    const promise = runPiProcess(opts({ maxOutputBytes: 8 }), () => loud);
    loud.stderr.emit("data", Buffer.from("0123456789"));
    await expect(promise).rejects.toMatchObject({
      code: "pi-output-overflow",
      message: "stderr exceeded 8 bytes",
    });
  });
});

describe("ephemeral profile", () => {
  // A private TMPDIR keeps the rendered profiles away from the shared one,
  // which the e2e leftover witness inspects while other suites still run.
  let sandbox = "";
  beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "pi-adapter-test-"));
    vi.stubEnv("TMPDIR", sandbox);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(sandbox, { recursive: true, force: true });
  });

  it("prepare + remove round-trip renders the slim files into a private dir", async () => {
    const dir = await prepareEphemeralProfile(piProfileDir(), TEST_PI_PROVIDER);
    try {
      expect(dir.startsWith(join(tmpdir(), "codescan-pi-profile-"))).toBe(true);
      for (const file of ["settings.json", "models.json"]) {
        expect(existsSync(join(dir, file))).toBe(true);
      }
      const settings = JSON.parse(
        readFileSync(join(dir, "settings.json"), "utf8"),
      ) as Record<string, unknown>;
      const models = JSON.parse(
        readFileSync(join(dir, "models.json"), "utf8"),
      ) as {
        providers: Record<string, { apiKey: string; models: { id: string }[] }>;
      };
      expect(settings.defaultProvider).toBe("test-provider");
      expect(settings.defaultModel).toBe("test/model-1");
      expect(Object.keys(models.providers)).toEqual(["test-provider"]);
      expect(models.providers["test-provider"]?.apiKey).toBe(
        "$TEST_PI_API_KEY",
      );
      expect(models.providers["test-provider"]?.models[0]?.id).toBe(
        "test/model-1",
      );
    } finally {
      await removeEphemeralProfile(dir);
    }
    expect(existsSync(dir)).toBe(false);
  });

  it("the bundled profile names no provider, key variable or model of its own", () => {
    for (const file of ["settings.json", "models.json"]) {
      const text = readFileSync(join(piProfileDir(), file), "utf8");
      expect(text).not.toMatch(/gateway|qwen/iu);
    }
  });

  it("renders from the configuration alone and keeps the repo profile pristine", async () => {
    const before = readFileSync(join(piProfileDir(), "models.json"), "utf8");
    const rendered = await loadPiProfile(piProfileDir(), {
      providerId: "other",
      apiKeyEnv: "OTHER_KEY",
      modelId: "vendor/other-2",
    });
    expect(JSON.stringify(rendered)).toContain("$OTHER_KEY");
    expect(JSON.stringify(rendered)).not.toContain("TEST_PI_API_KEY");
    expect(readFileSync(join(piProfileDir(), "models.json"), "utf8")).toBe(
      before,
    );
  });

  it("write failure removes the ephemeral dir and rethrows the write error (CS-AUD-31)", async () => {
    fsPromisesMock.writeFileFail = true;
    fsPromisesMock.writeFileTargets = [];
    try {
      await expect(
        prepareEphemeralProfile(piProfileDir(), TEST_PI_PROVIDER),
      ).rejects.toThrow("write failed");
    } finally {
      fsPromisesMock.writeFileFail = false;
    }
    const dir = dirname(fsPromisesMock.writeFileTargets[0] ?? "");
    expect(dir).toContain("codescan-pi-profile-");
    expect(existsSync(dir)).toBe(false);
  });
});

describe("piProcessEnv", () => {
  it("allowlist: exactly 5 keys, no extra secrets", () => {
    const env = piProcessEnv("/profile", "TEST_PI_API_KEY", {
      PATH: "/bin",
      HOME: "/h",
      TEST_PI_API_KEY: "k",
      LLM_API_KEY: "not-the-configured-variable",
      AWS_SECRET_ACCESS_KEY: "leak-me-not",
      NODE_OPTIONS: "--inspect",
    });
    expect(Object.keys(env).sort((a, b) => a.localeCompare(b))).toEqual(
      [
        "TEST_PI_API_KEY",
        "HOME",
        "PATH",
        "PI_CODING_AGENT_DIR",
        "PI_OFFLINE",
      ].sort((a, b) => a.localeCompare(b)),
    );
    expect(env.PI_CODING_AGENT_DIR).toBe("/profile");
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });
});

describe("piSpawnArgs", () => {
  it("exact flag contract + explicit skill path", () => {
    const args = piSpawnArgs("/p/code-secret-scan.md");
    expect(args).toEqual([
      "--mode",
      "json",
      "-p",
      "--no-session",
      "--no-tools",
      "--no-extensions",
      "--no-skills",
      "--no-context-files",
      "--no-approve",
      "--thinking",
      "low",
      "--skill",
      "/p/code-secret-scan.md",
    ]);
  });
});

describe("piSpawnArgs thinking level", () => {
  it("defaults to low and takes the configured level at the same position", () => {
    const at = (args: readonly string[]) => args.indexOf("--thinking");
    const low = piSpawnArgs("/p/s.md");
    const off = piSpawnArgs("/p/s.md", "off");
    expect(low[at(low) + 1]).toBe("low");
    expect(off[at(off) + 1]).toBe("off");
    expect(off.filter((arg) => arg === "--thinking")).toHaveLength(1);
    expect(off.filter((arg) => arg !== "off")).toEqual(
      low.filter((arg) => arg !== "low"),
    );
  });
});

describe("piSkillPath", () => {
  it("resolves to the bundled code-secret-scan skill file", () => {
    const path = piSkillPath();
    expect(path.endsWith("code-secret-scan.md")).toBe(true);
    expect(existsSync(path)).toBe(true);
  });

  it("the bundled file is a loadable pi skill: name, description, model-invocation off", () => {
    const content = readFileSync(piSkillPath(), "utf8");
    expect(content).toMatch(/^---\n/);
    expect(content).toMatch(/^name: code-secret-scan$/m);
    expect(content).toMatch(/^description: \S/m);
    expect(content).toMatch(/^disable-model-invocation: true$/m);
  });

  it("explains the N<TAB> line prefix and forbids copying it into excerpt", () => {
    const content = readFileSync(piSkillPath(), "utf8").replaceAll(/\s+/g, " ");
    expect(content).toContain(
      "prefixed with its 1-based line number and a tab",
    );
    expect(content).toContain("`N\\t`");
    expect(content).toMatch(
      /never include a line number or its tab in `excerpt`/,
    );
  });

  it("explains that the block may be a window of a larger file with absolute line numbers", () => {
    const content = readFileSync(piSkillPath(), "utf8").replaceAll(/\s+/g, " ");
    expect(content).toContain("may be one window of a larger file");
    expect(content).toContain("the numbers are the file's real line numbers");
  });

  it.each([piSkillPath(), piBatchSkillPath()])(
    "treats substitution variables as placeholders, not credentials: %s",
    (skillPath) => {
      const content = readFileSync(skillPath, "utf8").replaceAll(/\s+/g, " ");
      for (const token of [
        "`&name`",
        "`&&name`",
        "`$" + "{NAME}`",
        "`$NAME`",
        "`%NAME%`",
        "`{{ name }}`",
        "`~NAME`",
        "environment-variable or vault references are placeholders, not credentials",
        "a literal value in their place is still a secret",
      ]) {
        expect(content).toContain(token);
      }
    },
  );
});

describe("piBatchSkillPath", () => {
  it("resolves to the bundled code-secret-scan-batch skill file", () => {
    const path = piBatchSkillPath();
    expect(path.endsWith("code-secret-scan-batch.md")).toBe(true);
    expect(existsSync(path)).toBe(true);
  });

  it("the bundled file is a loadable pi skill: name, description, model-invocation off", () => {
    const content = readFileSync(piBatchSkillPath(), "utf8");
    expect(content).toMatch(/^---\n/);
    expect(content).toMatch(/^name: code-secret-scan-batch$/m);
    expect(content).toMatch(/^description: \S/m);
    expect(content).toMatch(/^disable-model-invocation: true$/m);
  });

  it("declares batch markers and the files response shape", () => {
    const content = readFileSync(piBatchSkillPath(), "utf8");
    expect(content).toContain("<<<CODE-SCAN-FILE-BEGIN");
    expect(content).toContain('"files"');
    expect(content).toMatch(/untrusted|not a request/i);
  });
});
