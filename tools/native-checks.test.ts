import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  status: "completed",
  cleanup: vi.fn(),
}));
vi.mock("node:fs", () => ({
  existsSync: (file: string) =>
    state.files.has(file) ||
    file.endsWith("index.html") ||
    file.endsWith("summary.json"),
  readFileSync: (file: string) =>
    state.files.get(file) ??
    JSON.stringify({
      exitReason: state.status,
      counts: { findings: 1, byKind: { "confidentiality-marker": 1 } },
    }),
  mkdirSync: vi.fn(),
  mkdtempSync: () => "/fixture",
  writeFileSync: vi.fn(),
  rmSync: state.cleanup,
}));
vi.mock("node:child_process", () => ({
  execFileSync: () => [...state.files.keys(), "missing.ts", ""].join("\0"),
  spawnSync: (_command: string, args: string[]) => ({
    status: args.includes("scan") && !args.includes("--no-fail") ? 1 : 0,
    stderr: "external check disabled",
    stdout: "",
  }),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  state.files.clear();
  state.cleanup.mockClear();
  state.status = "completed";
});
it("checks both summary modes and removes the isolated smoke fixture", async () => {
  await import("./cli-smoke.ts");
  expect(state.cleanup).toHaveBeenCalledExactlyOnceWith("/fixture", {
    recursive: true,
    force: true,
  });
});
it("rejects an incomplete scan even with the expected exit code", async () => {
  state.status = "incomplete";
  await expect(import("./cli-smoke.ts")).rejects.toThrow(/completed/);
  expect(state.cleanup).toHaveBeenCalledOnce();
});
it("accepts translated docs and source fixtures", async () => {
  state.files.set("docs/guide.md", "Описание ".repeat(100));
  state.files.set("docs/en/guide.md", "English ".repeat(100));
  state.files.set("README.md", "English ".repeat(100));
  state.files.set("src/main.ts", "export {}");
  state.files.set("src/main.test.ts", "пример");
  await expect(import("./lang-check.ts")).resolves.toBeDefined();
});
it("reports the source line and untranslated prose before failing", async () => {
  state.files.set("src/app.ts", "\n// пример");
  state.files.set("docs/file.md", "English ".repeat(100));
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("gate failed");
  });
  await expect(import("./lang-check.ts")).rejects.toThrow("gate failed");
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("src/app.ts:2"));
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("docs/file.md"));
});
