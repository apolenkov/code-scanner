import { access, rm } from "node:fs/promises";

import { removeEphemeralProfile, runPiProcess } from "@codescan/detectors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { piCall } from "./pi-batch-call.js";

// Pi itself is never started: only the process runner is replaced, the
// profile staging, argument building and verdict parsing stay real
// (profile removal is a pass-through spy so a test can make it fail).
vi.mock("@codescan/detectors", async (original) => {
  const actual = await original<typeof import("@codescan/detectors")>();
  return {
    ...actual,
    runPiProcess: vi.fn(),
    removeEphemeralProfile: vi.fn(actual.removeEphemeralProfile),
  };
});

const runner = vi.mocked(runPiProcess);

const piOutput = (text: string, stopReason = "stop"): string =>
  `${JSON.stringify({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      stopReason,
      usage: { input: 7, output: 3 },
    },
  })}\n`;

const verdict = '{"files":[{"file":1,"findings":[]},{"file":2,"findings":[]}]}';

beforeEach(() => {
  runner.mockReset();
  vi.stubEnv("BENCH_PI_PROVIDER_ID", "test-provider");
  vi.stubEnv("BENCH_PI_API_KEY_ENV", "TEST_PI_API_KEY");
  vi.stubEnv("BENCH_PI_MODEL_ID", "test/model-1");
});

describe("piCall", () => {
  it.each(["stop", "end_turn"])(
    "returns the verified entries and usage on stop reason %s",
    async (stopReason) => {
      runner.mockResolvedValue({
        stdout: piOutput(verdict, stopReason),
        stderr: "",
      });
      const out = await piCall(["a", "b"]);
      expect(out.code).toBeUndefined();
      expect(out.usage).toEqual({ input: 7, output: 3 });
      expect(out.entries?.map((entry) => entry.file)).toEqual([1, 2]);
    },
  );

  it("passes the thinking level to Pi and removes the ephemeral profile", async () => {
    runner.mockResolvedValue({ stdout: piOutput(verdict), stderr: "" });
    await piCall(["a", "b"], "off");
    const options = runner.mock.calls[0]?.[0];
    const args = options?.args ?? [];
    expect(args[args.indexOf("--thinking") + 1]).toBe("off");
    const profile = options?.env.PI_CODING_AGENT_DIR ?? "";
    expect(profile).not.toBe("");
    await expect(access(profile)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("defaults to the low thinking level", async () => {
    runner.mockResolvedValue({ stdout: piOutput(verdict), stderr: "" });
    await piCall(["a", "b"]);
    const args = runner.mock.calls[0]?.[0].args ?? [];
    expect(args[args.indexOf("--thinking") + 1]).toBe("low");
  });

  it("ignores a failed profile cleanup", async () => {
    runner.mockResolvedValue({ stdout: piOutput(verdict), stderr: "" });
    vi.mocked(removeEphemeralProfile).mockRejectedValueOnce(new Error("busy"));
    const out = await piCall(["a", "b"]);
    // The failed removal left the profile behind: remove it here so the
    // run leaves no temp directory.
    const profile = runner.mock.calls[0]?.[0].env.PI_CODING_AGENT_DIR ?? "";
    expect(profile).not.toBe("");
    await access(profile);
    await rm(profile, { recursive: true, force: true });
    expect(out.entries).toHaveLength(2);
  });

  it("reports pi-run-failed when the process fails", async () => {
    runner.mockRejectedValue(new Error("spawn failed"));
    expect(await piCall(["a"])).toEqual({
      usage: { input: 0, output: 0 },
      code: "pi-run-failed",
    });
  });

  it("reports pi-run-failed when Pi printed no assistant message", async () => {
    runner.mockResolvedValue({ stdout: "not json\n", stderr: "" });
    expect(await piCall(["a"])).toMatchObject({ code: "pi-run-failed" });
  });

  it("reports pi-stop with the spent usage on an abnormal stop", async () => {
    runner.mockResolvedValue({
      stdout: piOutput(verdict, "length"),
      stderr: "",
    });
    expect(await piCall(["a", "b"])).toEqual({
      usage: { input: 7, output: 3 },
      code: "pi-stop",
    });
  });

  it("reports pi-verdict-invalid when the answer does not cover the batch", async () => {
    runner.mockResolvedValue({ stdout: piOutput("not a verdict"), stderr: "" });
    expect(await piCall(["a", "b"])).toEqual({
      usage: { input: 7, output: 3 },
      code: "pi-verdict-invalid",
    });
  });
});
