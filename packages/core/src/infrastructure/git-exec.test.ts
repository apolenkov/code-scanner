import { afterEach, describe, expect, it, vi } from "vitest";

const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

import { nodeExecFile } from "./git-exec.js";

// A plain (non-promisify.custom) callback mock: util.promisify resolves with
// the second callback argument, which is the {stdout, stderr} shape.
type Callback = (error: Error | null, value?: unknown) => void;

describe("nodeExecFile", () => {
  afterEach(() => {
    execFileMock.mockReset();
    vi.unstubAllEnvs();
  });

  const run = async (): Promise<Record<string, unknown>> => {
    execFileMock.mockImplementation(
      (
        _file: string,
        _args: readonly string[],
        _options: unknown,
        callback: Callback,
      ) => {
        callback(null, { stdout: "", stderr: "" });
      },
    );
    await nodeExecFile("git", ["status"], {
      cwd: "/synthetic",
      encoding: "utf8",
      maxBuffer: 1024,
      timeout: 1000,
    });
    return execFileMock.mock.calls[0]?.[2] as Record<string, unknown>;
  };

  it("kills a timed-out git with SIGKILL", async () => {
    expect((await run()).killSignal).toBe("SIGKILL");
  });

  it("pins the C locale so the not-a-repository check matches English", async () => {
    vi.stubEnv("LC_ALL", "de_DE.UTF-8");
    vi.stubEnv("LANG", "de_DE.UTF-8");
    const env = (await run()).env as Record<string, string>;
    expect(env.LC_ALL).toBe("C");
  });
});
