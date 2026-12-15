import { afterEach, describe, expect, it, vi } from "vitest";

const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

import { nodeExec } from "./gitleaks-exec.js";

type Callback = (error: Error | null, value?: unknown) => void;

afterEach(() => {
  execFileMock.mockReset();
});

const nodeexec_t1 = (): void => {
  it("kills a timed-out or aborted gitleaks with SIGKILL", async () => {
    execFileMock.mockImplementation((...args: unknown[]) => {
      const callback = args.at(-1) as Callback;
      callback(null, { stdout: "", stderr: "" });
    });
    await nodeExec("gitleaks", ["dir"], {
      cwd: "/synthetic",
      env: {},
      timeout: 1000,
    });
    const options = execFileMock.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(options.killSignal).toBe("SIGKILL");
    expect(options.timeout).toBe(1000);
  });
};

describe("nodeExec", () => {
  nodeexec_t1();
});
