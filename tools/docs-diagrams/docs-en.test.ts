// Tests for the English documentation layer gate.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  findCyrillic,
  findMissingAdrs,
  findMissingFlags,
  main,
  usageFromSource,
} from "../docs-en.js";

describe("findCyrillic", () => {
  it("reports prose lines with Cyrillic and ignores code", () => {
    const text = [
      "Plain English.",
      "Слово в прозе.",
      "A `код` span is fine.",
      "```text",
      "блок кода",
      "```",
      "After the block.",
    ].join("\n");
    expect(findCyrillic({ "docs/en/a.md": text })).toEqual(["docs/en/a.md:2"]);
  });
});

describe("findMissingAdrs", () => {
  it("names ADR files the page does not link and skips other files", () => {
    const page = "[0001](../adr/0001-first.md)";
    expect(findMissingAdrs(["0001-first.md", "0002-second.md", "README.md"], page)).toEqual([
      "0002-second.md",
    ]);
  });
});

describe("findMissingFlags", () => {
  it("compares whole flags, so a longer flag does not cover a shorter one", () => {
    const help = "  --pi-batch  on\n  --no-pi-batch  off\n  --reveal  plain";
    expect(findMissingFlags(help, "`--no-pi-batch` and `--reveal`")).toEqual(["--pi-batch"]);
  });
  it("accepts a page that names every flag", () => {
    expect(findMissingFlags("--a-b and --c", "--a-b, --c")).toEqual([]);
  });
});

describe("usageFromSource", () => {
  it("returns the template literal of the USAGE constant", () => {
    const source = "const a = 1;\nexport const USAGE = `line --one\n  --two`;\nconst b = 2;";
    expect(usageFromSource(source)).toBe("line --one\n  --two");
  });
  it("returns an empty string when the constant is missing or unterminated", () => {
    expect(usageFromSource("const a = 1;")).toBe("");
    expect(usageFromSource("export const USAGE = `open")).toBe("");
  });
});

const setupDocs = (): {
  readonly root: string;
  readonly write: (rel: string, text: string) => void;
} => {
  const root = mkdtempSync(join(tmpdir(), "docs-en-"));
  onTestFinished(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  const write = (rel: string, text: string): void => {
    writeFileSync(join(root, rel), text);
  };
  mkdirSync(join(root, "docs/en"), { recursive: true });
  mkdirSync(join(root, "docs/adr"));
  write("docs/adr/0001-first.md", "# 1\n");
  write("docs/en/decisions.md", "[0001](../adr/0001-first.md)\n");
  write("docs/en/usage.md", "`--reveal`\n");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  return { root, write };
};

describe("main", () => {
  it("passes on a complete English layer", () => {
    const { root } = setupDocs();
    expect(main(root, "--reveal")).toBe(0);
  });

  it("fails on a missing decision, a missing flag and Cyrillic", () => {
    const { root, write } = setupDocs();
    write("docs/adr/0002-second.md", "# 2\n");
    write("docs/en/extra.md", "Русский текст.\n");
    expect(main(root, "--reveal --example")).toBe(1);
    const errors = vi.mocked(console.error).mock.calls.map((c) => String(c[0]));
    expect(errors).toEqual([
      "cyrillic in English docs: docs/en/extra.md:1",
      "decision not listed: docs/adr/0002-second.md",
      "flag not documented: --example",
    ]);
  });

  it("checks pages in subdirectories of docs/en", () => {
    const { root, write } = setupDocs();
    mkdirSync(join(root, "docs/en/sub"));
    write("docs/en/sub/page.md", "Русский текст.\n");
    expect(main(root, "--reveal")).toBe(1);
    expect(vi.mocked(console.error).mock.calls.map((c) => String(c[0]))).toEqual([
      "cyrillic in English docs: docs/en/sub/page.md:1",
    ]);
  });
});

describe("main help text", () => {
  it("reads the help text from the CLI source when none is passed", () => {
    const { root, write } = setupDocs();
    mkdirSync(join(root, "apps/cli/src/args"), { recursive: true });
    write("apps/cli/src/args/args.ts", "export const USAGE = `--reveal`;\n");
    expect(main(root)).toBe(0);
    write("apps/cli/src/args/args.ts", "export const USAGE = `--reveal --example`;\n");
    expect(main(root)).toBe(1);
  });

  it("fails when the help text cannot be found", () => {
    const { root, write } = setupDocs();
    mkdirSync(join(root, "apps/cli/src/args"), { recursive: true });
    write("apps/cli/src/args/args.ts", "export const OTHER = 1;\n");
    expect(main(root)).toBe(1);
  });

  it("fails when the English layer is absent", () => {
    const { root } = setupDocs();
    rmSync(join(root, "docs/en"), { recursive: true });
    expect(main(root, "")).toBe(1);
  });
});
