import { describe, expect, it, vi } from "vitest";

import { PI_MAX_OUTPUT_BYTES } from "./pi.adapter.js";
import {
  detector,
  FakeChild,
  fakeSpawnResponding,
  input,
  item,
  sequenceSpawn,
  stdinOf,
  verdict,
  verdictJsonl,
  WINDOWED,
} from "./pi.detector.fixture.js";
import { fsPromisesMock } from "./pi.detector.fs-mock.fixture.js";
import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./pi.detector.fs-mock.fixture.js")).mockNodeFsPromises(
    importOriginal,
  ),
);
const clearFsMock = (): void => {
  fsPromisesMock.mkdtempCalls = 0;
  fsPromisesMock.rmFail = false;
  fsPromisesMock.rmTargets = [];
};

const drainRmTargets = async (): Promise<void> => {
  for (const target of fsPromisesMock.rmTargets.splice(0)) {
    await fsPromisesMock.realRm?.(target, { recursive: true });
  }
};

describe("pi.detector", () => {
  describe("windows for files over the target (spec: Окна для файлов сверх контекста)", () => {
    it("leaves a file within the target to the single-call path", async () => {
      const spawn = sequenceSpawn([verdictJsonl(verdict([]))]);
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: 10_000,
      }).scan(input(item(WINDOWED)));
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(stdinOf(spawn, 0)).toContain("<<<CODE-SCAN-FILE-BEGIN>>>\n1\t");
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.diagnostics).toBeUndefined();
    });
  });

  it("pi-spawn-failed is single-shot", async () => {
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      queueMicrotask(() => child.emit("error", new Error("ENOENT")));
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-spawn-failed" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("pi-output-overflow is single-shot", async () => {
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      queueMicrotask(() =>
        child.stdout.emit("data", Buffer.alloc(PI_MAX_OUTPUT_BYTES + 1)),
      );
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-output-overflow" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("pi-timeout is single-shot", async () => {
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      // Closes on SIGTERM, as a real process would.
      child.kill = (signal: NodeJS.Signals) => {
        child.kills.push(signal);
        queueMicrotask(() => child.emit("close", null, signal));
        return true;
      };
      return child;
    });
    const result = await detector({ spawnImpl: spawn, timeoutMs: 5 }).scan(
      input(item("x")),
    );
    expect(result).toEqual({ status: "error", code: "pi-timeout" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("no retry starts once the signal is aborted", async () => {
    const controller = new AbortController();
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      controller.abort();
      child.respond(verdictJsonl(verdict([]), "length"));
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(result.status).not.toBe("ok");
  });

  it("aborted signal also stops retries of a missing message", async () => {
    const controller = new AbortController();
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      controller.abort();
      child.respond("");
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    expect(result).toEqual({ status: "skipped", reason: "pi-scan-aborted" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("exit≠0 → error pi-exit", async () => {
    const spawn = fakeSpawnResponding("", 1);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-exit" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("file > cap → skipped + pi-file-too-large, no spawn", async () => {
    const spawn = fakeSpawnResponding("");
    const result = await detector({ spawnImpl: spawn, maxFileBytes: 4 }).scan(
      input(item("a long text")),
    );
    if (result.status !== "skipped") throw new Error("expected skipped");
    expect(result.reason).toBe("pi-file-too-large");
    expect(result.diagnostics?.[0]?.code).toBe("pi-file-too-large");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("empty file → skipped + pi-empty-file, no spawn", async () => {
    const spawn = fakeSpawnResponding("");
    const result = await detector({ spawnImpl: spawn }).scan(input(item("")));
    if (result.status !== "skipped") throw new Error("expected skipped");
    expect(result.reason).toBe("pi-empty-file");
    expect(result.diagnostics?.[0]?.code).toBe("pi-empty-file");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("pre-aborted scan → skipped pi-scan-aborted, no mkdtemp, no spawn", async () => {
    clearFsMock();
    const controller = new AbortController();
    controller.abort();
    const spawn = fakeSpawnResponding(verdictJsonl(verdict([])));
    const result = await detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    // An aborted file was never evaluated — skipped (like
    // oss-scan-aborted) so a resume pass rechecks it, and no ephemeral
    // profile work happens at all.
    expect(result).toMatchObject({ status: "skipped" });
    expect(fsPromisesMock.mkdtempCalls).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("abort mid-run → skipped, not an error (killed run must not be a verdict)", async () => {
    const controller = new AbortController();
    const child = new FakeChild();
    const spawn = vi.fn(() => child); // never finishes — the abort ends it
    const pending = detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    // Wait until the child is actually spawned — aborting earlier would
    // exercise the pre-abort path, not the mid-run one.
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    controller.abort();
    expect(await pending).toMatchObject({ status: "skipped" });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(child.kills).toContain("SIGKILL");
  });

  it("profile cleanup failure does not mask the primary error", async () => {
    fsPromisesMock.rmFail = true;
    try {
      const spawn = fakeSpawnResponding("", 1);
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item("x")),
      );
      expect(result).toEqual({ status: "error", code: "pi-exit" });
    } finally {
      fsPromisesMock.rmFail = false;
      await drainRmTargets();
    }
  });

  it("profile cleanup failure does not mask a successful verdict", async () => {
    fsPromisesMock.rmFail = true;
    try {
      const spawn = fakeSpawnResponding(verdictJsonl(verdict([])));
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item("x")),
      );
      expect(result.status).toBe("ok");
    } finally {
      fsPromisesMock.rmFail = false;
      await drainRmTargets();
    }
  });

  it("version includes modelId for the cache key", () => {
    expect(
      detector({ provider: { ...TEST_PI_PROVIDER, modelId: "m1" } }).version,
    ).toBe("pi@0.9.0:m1");
  });
});
