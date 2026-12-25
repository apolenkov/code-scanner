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

/** Runs the gate over the mocked files; returns every printed error line. */
const runGate = async (files: Record<string, string>): Promise<string[]> => {
  state.files.mockReturnValue(files);
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("gate failed");
  });
  await expect(import("./lang-check.ts")).rejects.toThrow("gate failed");
  return errors.mock.calls.map((call) => String(call[0]));
};

/**
 * Saved copies of the former Russian files with their real origin/main bytes
 * (`git show origin/main:<path>`, 25.12.2025). Kept here instead of read through
 * git, so every run checks the gate against the real content: on a fresh clone
 * without origin/main the old version could only skip, and a skip proves nothing.
 */
const legacyFiles: Record<string, string> = {
  "CLAUDE.md": "# Правила для агентов\n\n@AGENTS.md\n",
  ".github/ISSUE_TEMPLATE/bug_report.md": [
    "---",
    "name: Сообщить об ошибке",
    "about: Опишите сбой и способ его повторить",
    "labels: bug",
    "---",
    "",
    "## Как повторить",
    "",
    "Укажите команду, флаги и минимальный пример на синтетических данных.",
    "",
    "## Ожидание и результат",
    "",
    "Что должно было произойти? Что произошло? Приложите код выхода и вывод без секретов, ФИО и внутренних адресов.",
    "",
    "## Среда",
    "",
    "Укажите коммит Code Scanner, версию Node.js и операционную систему.",
    "",
  ].join("\n"),
};

it("accepts English docs, *.ru.md copies and source fixtures", async () => {
  state.files.mockReturnValue({
    "docs/guide.md": "English ".repeat(100),
    "docs/en/guide.md": "English ".repeat(100),
    "openspec/specs/github-workflows/spec.md": "English ".repeat(100),
    "docs/guide.ru.md": "Описание ".repeat(100),
    "README.md": "English ".repeat(100),
    "README.ru.md": "Описание ".repeat(100),
    "packages/core/readme.md": "English ".repeat(100),
    "src/main.ts": "export {}",
    "src/main.test.ts": "пример",
  });
  await expect(import("./lang-check.ts")).resolves.toBeDefined();
});
it("accepts Cyrillic inside fenced blocks and inline code of English docs", async () => {
  state.files.mockReturnValue({
    "docs/guide.md": [
      "The marker is `Коммерческая тайна` in an English sentence.",
      "```text",
      "блок кода",
      "```",
      "English prose after the block.",
    ].join("\n"),
  });
  await expect(import("./lang-check.ts")).resolves.toBeDefined();
});
it("reports the source line and Russian prose before failing", async () => {
  const errors = await runGate({
    "src/app.ts": "\n// пример",
    "docs/file.md": "Описание ".repeat(100),
  });
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.stringContaining("src/app.ts:2"),
      expect.stringContaining("docs/file.md:1"),
    ]),
  );
});
it("reports a short Russian file with the file and the line", async () => {
  const errors = await runGate({ "docs/stub.md": "# Заглушка\n\nПара русских слов.\n" });
  expect(errors).toEqual(expect.arrayContaining([expect.stringContaining("docs/stub.md:1")]));
});
it("reports one Russian paragraph inside a long English document", async () => {
  const lines = Array.from({ length: 30 }, () => "English filler prose for the document. ");
  lines[14] = "Русский абзац внутри длинного английского документа.";
  const errors = await runGate({ "docs/long.md": lines.join("\n") });
  expect(errors).toEqual(expect.arrayContaining([expect.stringContaining("docs/long.md:15")]));
});
it("reports a Russian package readme as not English", async () => {
  const errors = await runGate({ "apps/cli/readme.md": "Описание ".repeat(100) });
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.stringContaining("apps/cli/readme.md"),
      expect.stringContaining("not English"),
    ]),
  );
});
it("reports the former Russian files copied from origin/main", async () => {
  const errors = await runGate(legacyFiles);
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.stringContaining("CLAUDE.md:"),
      expect.stringContaining(".github/ISSUE_TEMPLATE/bug_report.md:"),
    ]),
  );
});
