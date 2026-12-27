import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type * as nodeFsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeChild } from "../shared/fake-child.fixture.js";
import type { PiSpawnOptions } from "./pi.adapter.js";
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
const fsMock = vi.hoisted(() => ({
  writeFileFail: vi.fn<() => boolean>(() => false),
  writeFileTargets: vi.fn<(path: string) => void>(() => undefined),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof nodeFsPromises>();
  return {
    ...mod,
    writeFile: (
      path: Parameters<typeof mod.writeFile>[0],
      data: Parameters<typeof mod.writeFile>[1],
    ) => {
      fsMock.writeFileTargets(typeof path === "string" ? path : "");
      return fsMock.writeFileFail()
        ? Promise.reject(new Error("write failed"))
        : mod.writeFile(path, data);
    },
  };
});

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

const successTest = (): void => {
  it("success: stdin receives input, close 0 → stdout", async () => {
    const child = createFakeChild();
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
};

const exitTest = (): void => {
  it("exit code ≠0 → pi-exit", async () => {
    const child = createFakeChild();
    const promise = runPiProcess(opts(), () => child);
    child.finish(1, "", "boom");
    await expect(promise).rejects.toMatchObject({ code: "pi-exit" });
  });
};

const timeoutTest = (): void => {
  it("timeout → SIGTERM then SIGKILL, code pi-timeout", async () => {
    const child = createFakeChild();
    const promise = runPiProcess(opts({ timeoutMs: 20, killGraceMs: 15 }), () => child);
    await expect(promise).rejects.toMatchObject({ code: "pi-timeout" });
    expect(child.kills).toContain("SIGTERM");
    // SIGKILL is armed by the grace timer — let it fire.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(child.kills).toContain("SIGKILL");
  });
};

const timeoutCloseTest = (): void => {
  it("timeout settles only after the process closes", async () => {
    const child = createFakeChild();
    const settled = vi.fn();
    const promise = runPiProcess(opts({ timeoutMs: 10, killGraceMs: 1000 }), () => child).catch(
      (error: unknown) => {
        settled();
        return error;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(child.kills).toEqual(["SIGTERM"]);
    expect(settled).not.toHaveBeenCalled();
    child.emit("close", null, "SIGTERM");
    await expect(promise).resolves.toMatchObject({ code: "pi-timeout" });
  });
};

const stdinFailureTest = (): void => {
  it("kills the child when its stdin cannot be written", async () => {
    const child = createFakeChild();
    child.stdin.write.mockImplementation(() => {
      throw new Error("EPIPE");
    });
    child.kill.mockImplementation((signal?: NodeJS.Signals) => {
      queueMicrotask(() => child.emit("close", null, signal));
      return true;
    });
    const promise = runPiProcess(opts(), () => child);

    // The child never received its input: fail() disarms the deadline, so
    // the failure path itself has to terminate it.
    await expect(promise).rejects.toMatchObject({ code: "pi-spawn-failed" });
    expect(child.kills).toContain("SIGKILL");
  });
};

const spawnErrorTest = (): void => {
  it("spawn error → pi-spawn-failed", async () => {
    const child = createFakeChild();
    const promise = runPiProcess(opts(), () => child);
    child.emit("error", new Error("ENOENT"));
    await expect(promise).rejects.toMatchObject({ code: "pi-spawn-failed" });
  });
};

const overflowTest = (): void => {
  it("stdout overflow → pi-output-overflow + kill", async () => {
    const child = createFakeChild();
    const promise = runPiProcess(opts({ maxOutputBytes: 8 }), () => child);
    child.stdout.emit("data", Buffer.from("0123456789"));
    await expect(promise).rejects.toMatchObject({
      code: "pi-output-overflow",
    });
    expect(child.kills).toContain("SIGKILL");
  });
};

const preAbortTest = (): void => {
  it("a pre-aborted signal → pi-timeout before spawn", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = vi.fn(() => createFakeChild());
    await expect(runPiProcess(opts({ signal: controller.signal }), spawn)).rejects.toMatchObject({
      code: "pi-timeout",
    });
    expect(spawn).not.toHaveBeenCalled();
  });
};

const abortDuringSpawnTest = (): void => {
  it("an abort landing during spawn kills only after stdin is fed", async () => {
    const controller = new AbortController();
    const child = createFakeChild();
    const log = vi.fn<(entry: string) => void>();
    child.stdin.write.mockImplementation(() => {
      log("write");
    });
    child.kill.mockImplementation(() => {
      log("kill");
      return true;
    });
    const promise = runPiProcess(opts({ signal: controller.signal }), () => {
      controller.abort();
      return child;
    });
    await expect(promise).rejects.toMatchObject({ code: "pi-timeout" });
    expect(log.mock.calls.map(([entry]) => entry)).toEqual(["write", "kill"]);
  });
};

const messagesTest = (): void => {
  it("timeout and overflow messages name pi and the stream", async () => {
    const slow = createFakeChild();
    await expect(
      runPiProcess(opts({ timeoutMs: 20, killGraceMs: 5 }), () => slow),
    ).rejects.toMatchObject({
      code: "pi-timeout",
      message: "pi exceeded 20 ms",
    });
    const loud = createFakeChild();
    const promise = runPiProcess(opts({ maxOutputBytes: 8 }), () => loud);
    loud.stderr.emit("data", Buffer.from("0123456789"));
    await expect(promise).rejects.toMatchObject({
      code: "pi-output-overflow",
      message: "stderr exceeded 8 bytes",
    });
  });
};

describe("runPiProcess", () => {
  successTest();
  exitTest();
  timeoutTest();
  timeoutCloseTest();
  stdinFailureTest();
  spawnErrorTest();
  overflowTest();
  preAbortTest();
  abortDuringSpawnTest();
  messagesTest();
});

const sandboxDir = vi.fn<() => string>(() => "");

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "pi-adapter-test-"));
  sandboxDir.mockReturnValue(dir);
  vi.stubEnv("TMPDIR", dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(sandboxDir(), { recursive: true, force: true });
});

const roundTripTest = (): void => {
  it("prepare + remove round-trip renders the slim files into a private dir", async () => {
    const dir = await prepareEphemeralProfile(piProfileDir(), TEST_PI_PROVIDER);
    try {
      expect(dir.startsWith(join(tmpdir(), "codescan-pi-profile-"))).toBe(true);
      ["settings.json", "models.json"].forEach((file) => {
        expect(existsSync(join(dir, file))).toBe(true);
      });
      const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")) as Record<
        string,
        unknown
      >;
      const models = JSON.parse(readFileSync(join(dir, "models.json"), "utf8")) as {
        providers: Record<string, { apiKey: string; models: { id: string }[] }>;
      };
      expect(settings.defaultProvider).toBe("test-provider");
      expect(settings.defaultModel).toBe("test/model-1");
      expect(Object.keys(models.providers)).toEqual(["test-provider"]);
      expect(models.providers["test-provider"]?.apiKey).toBe("$TEST_PI_API_KEY");
      expect(models.providers["test-provider"]?.models[0]?.id).toBe("test/model-1");
    } finally {
      await removeEphemeralProfile(dir);
    }
    expect(existsSync(dir)).toBe(false);
  });
};

const pristineProfileTest = (): void => {
  it("the bundled profile names no provider, key variable or model of its own", () => {
    ["settings.json", "models.json"].forEach((file) => {
      const text = readFileSync(join(piProfileDir(), file), "utf8");
      expect(text).not.toMatch(/gateway|qwen/iu);
    });
  });
};

const renderTest = (): void => {
  it("renders from the configuration alone and keeps the repo profile pristine", async () => {
    const before = readFileSync(join(piProfileDir(), "models.json"), "utf8");
    const rendered = await loadPiProfile(piProfileDir(), {
      providerId: "other",
      baseUrl: "http://127.0.0.1:8080/v1",
      apiKeyEnv: "OTHER_KEY",
      modelId: "vendor/other-2",
    });
    expect(JSON.stringify(rendered)).toContain("http://127.0.0.1:8080/v1");
    expect(JSON.stringify(rendered)).not.toContain("llm.example.com");
    expect(JSON.stringify(rendered)).toContain("$OTHER_KEY");
    expect(JSON.stringify(rendered)).not.toContain("TEST_PI_API_KEY");
    expect(readFileSync(join(piProfileDir(), "models.json"), "utf8")).toBe(before);
  });
};

const writeFailureTest = (): void => {
  it("write failure removes the ephemeral dir and rethrows the write error", async () => {
    fsMock.writeFileFail.mockReturnValue(true);
    fsMock.writeFileTargets.mockClear();
    try {
      await expect(prepareEphemeralProfile(piProfileDir(), TEST_PI_PROVIDER)).rejects.toThrow(
        "write failed",
      );
    } finally {
      fsMock.writeFileFail.mockReturnValue(false);
    }
    const target = fsMock.writeFileTargets.mock.calls[0]?.[0] ?? "";
    const dir = dirname(target);
    expect(dir).toContain("codescan-pi-profile-");
    expect(existsSync(dir)).toBe(false);
  });
};

describe("ephemeral profile", () => {
  roundTripTest();
  pristineProfileTest();
  renderTest();
  writeFailureTest();
});

const allowlistTest = (): void => {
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
      ["TEST_PI_API_KEY", "HOME", "PATH", "PI_CODING_AGENT_DIR", "PI_OFFLINE"].sort((a, b) =>
        a.localeCompare(b),
      ),
    );
    expect(env.PI_CODING_AGENT_DIR).toBe("/profile");
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });
};

describe("piProcessEnv", () => {
  allowlistTest();
});

const flagsTest = (): void => {
  it("exact flag contract + explicit skill path", () => {
    const args = piSpawnArgs("/p/code-secret-scan.md");
    const expected = [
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
    ];
    expect(args).toEqual(expected);
  });
};

describe("piSpawnArgs", () => {
  flagsTest();
});

const thinkingTest = (): void => {
  it("defaults to low and takes the configured level at the same position", () => {
    const at = (args: readonly string[]) => args.indexOf("--thinking");
    const low = piSpawnArgs("/p/s.md");
    const off = piSpawnArgs("/p/s.md", "off");
    expect(low[at(low) + 1]).toBe("low");
    expect(off[at(off) + 1]).toBe("off");
    expect(off.filter((arg) => arg === "--thinking")).toHaveLength(1);
    expect(off.filter((arg) => arg !== "off")).toEqual(low.filter((arg) => arg !== "low"));
  });
};

describe("piSpawnArgs thinking level", () => {
  thinkingTest();
});

const skillPathTest = (): void => {
  it("resolves to the bundled code-secret-scan skill file", () => {
    const path = piSkillPath();
    expect(path.endsWith("code-secret-scan.md")).toBe(true);
    expect(existsSync(path)).toBe(true);
  });
};

const skillHeaderTest = (): void => {
  it("the bundled file is a loadable pi skill: name, description, model-invocation off", () => {
    const content = readFileSync(piSkillPath(), "utf8");
    expect(content).toMatch(/^---\n/);
    expect(content).toMatch(/^name: code-secret-scan$/m);
    expect(content).toMatch(/^description: \S/m);
    expect(content).toMatch(/^disable-model-invocation: true$/m);
  });
};

const skillPrefixTest = (): void => {
  it("explains the N<TAB> line prefix and forbids copying it into excerpt", () => {
    const content = readFileSync(piSkillPath(), "utf8").replaceAll(/\s+/g, " ");
    expect(content).toContain("prefixed with its 1-based line number and a tab");
    expect(content).toContain("`N\\t`");
    expect(content).toMatch(/never include a line number or its tab in `excerpt`/);
  });
};

const skillWindowTest = (): void => {
  it("explains that the block may be a window of a larger file with absolute line numbers", () => {
    const content = readFileSync(piSkillPath(), "utf8").replaceAll(/\s+/g, " ");
    expect(content).toContain("may be one window of a larger file");
    expect(content).toContain("the numbers are the file's real line numbers");
  });
};

const PLACEHOLDER_TOKENS = [
  "`&name`",
  "`&&name`",
  "`$" + "{NAME}`",
  "`$NAME`",
  "`%NAME%`",
  "`{{ name }}`",
  "`~NAME`",
  "environment-variable or vault references are placeholders, not credentials",
  "a literal value in their place is still a secret",
] as const;

const placeholdersTest = (): void => {
  it.each([piSkillPath(), piBatchSkillPath()])(
    "treats substitution variables as placeholders, not credentials: %s",
    (skillPath) => {
      const content = readFileSync(skillPath, "utf8").replaceAll(/\s+/g, " ");
      PLACEHOLDER_TOKENS.forEach((token) => {
        expect(content).toContain(token);
      });
    },
  );
};

describe("piSkillPath", () => {
  skillPathTest();
  skillHeaderTest();
  skillPrefixTest();
  skillWindowTest();
  placeholdersTest();
});

const batchPathTest = (): void => {
  it("resolves to the bundled code-secret-scan-batch skill file", () => {
    const path = piBatchSkillPath();
    expect(path.endsWith("code-secret-scan-batch.md")).toBe(true);
    expect(existsSync(path)).toBe(true);
  });
};

const batchHeaderTest = (): void => {
  it("the bundled batch file is a loadable pi skill: name, description, model-invocation off", () => {
    const content = readFileSync(piBatchSkillPath(), "utf8");
    expect(content).toMatch(/^---\n/);
    expect(content).toMatch(/^name: code-secret-scan-batch$/m);
    expect(content).toMatch(/^description: \S/m);
    expect(content).toMatch(/^disable-model-invocation: true$/m);
  });
};

const batchMarkersTest = (): void => {
  it("declares batch markers and the files response shape", () => {
    const content = readFileSync(piBatchSkillPath(), "utf8");
    expect(content).toContain("<<<CODE-SCAN-FILE-BEGIN");
    expect(content).toContain('"files"');
    expect(content).toMatch(/untrusted|not a request/i);
  });
};

describe("piBatchSkillPath", () => {
  batchPathTest();
  batchHeaderTest();
  batchMarkersTest();
});
