// Tests for the project spell check: code and Markdown fail on typos,
// correct examples pass, README.ru.md is skipped and the dictionary is clean.
import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const CSPELL = join(ROOT, "node_modules", "cspell", "bin.mjs");
const CONFIG = join(ROOT, "cspell.json");
const WORDS = join(ROOT, "cspell-words.txt");
const MAX_WORDS = 250;
const CHECKED_SUFFIXES = [".ts", ".tsx", ".cts", ".mts", ".js", ".mjs", ".cjs", ".md"] as const;
const TYPO_CODE =
  '// The value is teh one.\nexport const recieveMessage = "Русская строка интерфейса";\n';
const GOOD_CODE =
  '// The message goes to the user.\nexport const receiveMessage = "Русская строка интерфейса";\n';
const TYPO_MARKDOWN = "# Heading\n\nThe value is teh one.\n";
const QUOTED_TYPO_MARKDOWN = '# Heading\n\nChoose "recieve message" to proceed.\n';
const GOOD_MARKDOWN = "# Heading\n\nThe value is the one.\n";
const STRING_FIXTURE_CODE = 'export const fixture = "teh recieve";\n';

const temporaryDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "spell-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const runSpell = (dir: string, file: string): SpawnSyncReturns<string> =>
  spawnSync(
    process.execPath,
    [CSPELL, "--config", CONFIG, "--no-progress", "--no-summary", "--no-must-find-files", file],
    { cwd: dir, encoding: "utf8" },
  );

const spellFile = (name: string, text: string): SpawnSyncReturns<string> => {
  const dir = temporaryDir();
  writeFileSync(join(dir, name), text);
  return runSpell(dir, name);
};

const checkedTreeText = (): string => {
  const files = execFileSync("/usr/bin/git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter(
      (file) =>
        file !== "" &&
        file !== "README.ru.md" &&
        CHECKED_SUFFIXES.some((suffix) => file.endsWith(suffix)),
    );
  return files
    .map((file) => readFileSync(join(ROOT, file), "utf8"))
    .join("\n")
    .toLowerCase();
};

const dictionaryWords = (): readonly string[] => readFileSync(WORDS, "utf8").trimEnd().split("\n");

const rejectsTypos = (): void => {
  it.each([
    { kind: "code", name: "sample.ts", text: TYPO_CODE, expected: ["teh", "recieve"] },
    { kind: "markdown", name: "sample.md", text: TYPO_MARKDOWN, expected: ["teh"] },
    {
      kind: "quoted markdown",
      name: "sample.md",
      text: QUOTED_TYPO_MARKDOWN,
      expected: ["recieve"],
    },
  ])("rejects a typo in $kind", ({ name, text, expected }) => {
    const result = spellFile(name, text);
    expect(result.status).not.toBe(0);
    expected.forEach((word) => {
      expect(result.stdout).toContain(word);
    });
  });
};

const acceptsCorrectText = (): void => {
  it.each([
    { kind: "code", name: "sample.ts", text: GOOD_CODE },
    { kind: "markdown", name: "sample.md", text: GOOD_MARKDOWN },
    { kind: "code string fixture", name: "sample.ts", text: STRING_FIXTURE_CODE },
  ])("accepts correct $kind", ({ name, text }) => {
    const result = spellFile(name, text);
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
};

const skipsRussianReadme = (): void => {
  it("skips README.ru.md", () => {
    const result = spellFile("README.ru.md", TYPO_CODE);
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
};

const keepsDictionaryClean = (): void => {
  it("keeps the dictionary sorted, unique and limited", () => {
    const words = dictionaryWords();
    expect(words).toEqual(words.toSorted((a, b) => a.localeCompare(b)));
    expect(new Set(words).size).toBe(words.length);
    expect(words.length).toBeGreaterThan(0);
    expect(words.length).toBeLessThanOrEqual(MAX_WORDS);
  });

  it("lists only words that occur in checked text", () => {
    const text = checkedTreeText();
    expect(dictionaryWords().filter((word) => !text.includes(word))).toEqual([]);
    expect(dictionaryWords()).not.toContain("concurency");
    expect(dictionaryWords()).not.toContain("dobivka");
  });
};

describe("spell check examples", () => {
  rejectsTypos();
  acceptsCorrectText();
  skipsRussianReadme();
});

describe("spell dictionary", () => {
  keepsDictionaryClean();
});
