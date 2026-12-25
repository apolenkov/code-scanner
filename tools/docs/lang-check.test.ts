// Tests for the documentation language gate.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ files: vi.fn<() => Record<string, string>>(() => ({})) }));

vi.mock("node:fs", () => ({
  existsSync: (file: string) => Object.hasOwn(state.files(), file),
  readFileSync: (file: string) => state.files()[file] ?? "",
}));
vi.mock("node:child_process", () => ({
  execFileSync: () => [...Object.keys(state.files()), "missing.ts", ""].join("\0"),
}));
beforeEach(() => {
  state.files.mockReturnValue({});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});
it("accepts English docs, *.ru.md copies, listed paths and source fixtures", async () => {
  state.files.mockReturnValue({
    "docs/guide.md": "English ".repeat(100),
    "docs/en/guide.md": "English ".repeat(100),
    "openspec/specs/github-workflows/spec.md": "Описание ".repeat(100), // still on the NOT_TRANSLATED list
    "README.md": "English ".repeat(100),
    "README.ru.md": "Описание ".repeat(100),
    "packages/core/readme.md": "English ".repeat(100),
    "src/main.ts": "export {}",
    "src/main.test.ts": "пример",
  });
  await expect(import("./lang-check.ts")).resolves.toBeDefined();
});
it("reports the source line and Russian prose before failing", async () => {
  state.files.mockReturnValue({
    "src/app.ts": "\n// пример",
    "docs/file.md": "Описание ".repeat(100),
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("gate failed");
  });
  await expect(import("./lang-check.ts")).rejects.toThrow("gate failed");
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("src/app.ts:2"));
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("docs/file.md"));
});
it("fails a listed path that is already English, asking to remove it", async () => {
  state.files.mockReturnValue({
    "openspec/specs/repository-checks/spec.md": "English ".repeat(100),
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("gate failed");
  });
  await expect(import("./lang-check.ts")).rejects.toThrow("gate failed");
  expect(errors).toHaveBeenCalledWith(
    expect.stringContaining("remove it from the NOT_TRANSLATED list"),
  );
});
it("reports a Russian package readme as not English", async () => {
  state.files.mockReturnValue({
    "apps/cli/readme.md": "Описание ".repeat(100),
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("gate failed");
  });
  await expect(import("./lang-check.ts")).rejects.toThrow("gate failed");
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("apps/cli/readme.md"));
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("not English"));
});
