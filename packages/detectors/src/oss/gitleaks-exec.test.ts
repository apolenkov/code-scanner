import { afterEach, describe, expect, it, vi } from "vitest";

const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

import { nodeExec } from "./gitleaks-exec.js";

type Callback = (error: Error | null, value?: unknown) => void;

describe("nodeExec", () => {
  afterEach(() => {
    execFileMock.mockReset();
  });

  it("kills a timed-out or aborted gitleaks with SIGKILL", async () => {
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
    await nodeExec("gitleaks", ["dir"], {
      cwd: "/synthetic",
      env: {},
      timeout: 1000,
    });
    const options = execFileMock.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(options.killSignal).toBe("SIGKILL");
    expect(options.timeout).toBe(1000);
  });
});
