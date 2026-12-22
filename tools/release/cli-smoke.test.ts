// Tests for the smoke check of the built CLI.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  status: vi.fn<() => string>(() => "completed"),
  cleanup: vi.fn(),
}));

vi.mock("node:fs", () => ({
  existsSync: (file: string) => file.endsWith("index.html") || file.endsWith("summary.json"),
  readFileSync: () =>
    JSON.stringify({
      exitReason: state.status(),
      counts: { findings: 1, byKind: { "confidentiality-marker": 1 } },
    }),
  mkdirSync: vi.fn(),
  mkdtempSync: () => "/fixture",
  writeFileSync: vi.fn(),
  rmSync: state.cleanup,
}));
vi.mock("node:child_process", () => ({
  execFileSync: vi.fn(),
  spawnSync: (_command: string, args: string[]) => ({
    status: args.includes("scan") && !args.includes("--no-fail") ? 1 : 0,
    stderr: "external check disabled",
    stdout: "",
  }),
}));
beforeEach(() => {
  state.status.mockReturnValue("completed");
  state.cleanup.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});
it("checks both summary modes and removes the isolated smoke fixture", async () => {
  await import("./cli-smoke.ts");
  expect(state.cleanup).toHaveBeenCalledExactlyOnceWith("/fixture", {
    recursive: true,
    force: true,
  });
});
it("rejects an incomplete scan even with the expected exit code", async () => {
  state.status.mockReturnValue("incomplete");
  await expect(import("./cli-smoke.ts")).rejects.toThrow(/completed/);
  expect(state.cleanup).toHaveBeenCalledOnce();
});
