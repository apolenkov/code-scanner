// Tests for the native repository check scripts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  files: vi.fn<() => Record<string, string>>(() => ({})),
  status: vi.fn<() => string>(() => "completed"),
  cleanup: vi.fn(),
}));

vi.mock("node:fs", () => ({
  existsSync: (file: string) =>
    Object.hasOwn(state.files(), file) ||
    file.endsWith("index.html") ||
    file.endsWith("summary.json"),
  readFileSync: (file: string) => {
    const files = state.files();
    return (
      (Object.hasOwn(files, file) ? files[file] : undefined) ??
      JSON.stringify({
        exitReason: state.status(),
        counts: { findings: 1, byKind: { "confidentiality-marker": 1 } },
      })
    );
  },
  mkdirSync: vi.fn(),
  mkdtempSync: () => "/fixture",
  writeFileSync: vi.fn(),
  rmSync: state.cleanup,
}));
vi.mock("node:child_process", () => ({
  execFileSync: () => [...Object.keys(state.files()), "missing.ts", ""].join("\0"),
  spawnSync: (_command: string, args: string[]) => ({
    status: args.includes("scan") && !args.includes("--no-fail") ? 1 : 0,
    stderr: "external check disabled",
    stdout: "",
  }),
}));
beforeEach(() => {
  state.files.mockReturnValue({});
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
it("accepts translated docs and source fixtures", async () => {
  state.files.mockReturnValue({
    "docs/guide.md": "Описание ".repeat(100),
    "docs/en/guide.md": "English ".repeat(100),
    "README.md": "English ".repeat(100),
    "src/main.ts": "export {}",
    "src/main.test.ts": "пример",
  });
  await expect(import("../docs/lang-check.ts")).resolves.toBeDefined();
});
it("reports the source line and untranslated prose before failing", async () => {
  state.files.mockReturnValue({
    "src/app.ts": "\n// пример",
    "docs/file.md": "English ".repeat(100),
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("gate failed");
  });
  await expect(import("../docs/lang-check.ts")).rejects.toThrow("gate failed");
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("src/app.ts:2"));
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("docs/file.md"));
});
