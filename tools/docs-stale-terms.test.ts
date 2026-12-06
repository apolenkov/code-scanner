import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  findBrokenLinks,
  findStale,
  main,
  parseTerms,
} from "./docs-stale-terms.js";

const terms = parseTerms(String.raw`# c
\blaya\b`);

describe("findStale", () => {
  it("flags a removed term in a paragraph without an ADR", () => {
    expect(findStale({ "a.md": "ok\n\nПоток laya считает.\n" }, terms)).toEqual(
      [String.raw`a.md:3  \blaya\b`],
    );
  });
  it("allows the term next to an ADR reference and ignores identifiers", () => {
    expect(
      findStale(
        { "a.md": "Поток laya удалён, ADR 0009.\n\nlaya_assessments\n" },
        terms,
      ),
    ).toEqual([]);
  });
});

describe("findBrokenLinks", () => {
  it("reports missing relative targets only", () => {
    const md = "[a](x.md) [b](https://e.com) [c](#h) [d](y.md#s)";
    expect(
      findBrokenLinks({ "d/a.md": md }, (p) => p.endsWith("y.md")),
    ).toEqual(["d/a.md  x.md"]);
  });
});

describe("main", () => {
  let root: string;
  const write = (rel: string, text: string): void => {
    writeFileSync(join(root, rel), text);
  };
  const messages = (spy: { mock: { calls: unknown[][] } }): string[] =>
    spy.mock.calls.map((c) => String(c[0]));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "docs-stale-"));
    mkdirSync(join(root, "docs"));
    write("docs/removed-terms.txt", String.raw`\blaya\b`);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it("passes on clean markdown and counts the scanned files", () => {
    write("README.md", "Plain text.\n");
    write("docs/a.md", "More text.\n");
    write("docs/skip.txt", "laya\n");
    expect(main([], root)).toBe(0);
    expect(messages(vi.mocked(console.log))).toEqual([
      "docs-stale-terms: ok (2 files)",
    ]);
  });

  it("also scans docs/en when it exists", () => {
    mkdirSync(join(root, "docs/en"));
    write("docs/en/a.md", "laya is back.\n");
    expect(main([], root)).toBe(1);
    expect(messages(vi.mocked(console.error))).toEqual([
      String.raw`removed term without ADR: docs/en/a.md:1  \blaya\b`,
    ]);
  });

  it("scans pages in subdirectories of docs/en", () => {
    mkdirSync(join(root, "docs/en/sub"), { recursive: true });
    write("docs/en/sub/b.md", "laya is back.\n");
    expect(main([], root)).toBe(1);
    expect(messages(vi.mocked(console.error))).toEqual([
      String.raw`removed term without ADR: docs/en/sub/b.md:1  \blaya\b`,
    ]);
  });

  it("fails and names the file and line of a removed term", () => {
    write("README.md", "ok\n\nlaya is back.\n");
    expect(main([], root)).toBe(1);
    expect(messages(vi.mocked(console.error))).toEqual([
      String.raw`removed term without ADR: README.md:3  \blaya\b`,
    ]);
  });

  it("checks links only with --links", () => {
    write("README.md", "[gone](missing.md) [here](docs/a.md)\n");
    write("docs/a.md", "text\n");
    expect(main([], root)).toBe(0);
    expect(main(["--links"], root)).toBe(1);
    expect(messages(vi.mocked(console.error))).toEqual([
      "broken link: README.md  missing.md",
    ]);
  });

  it("accepts links whose targets exist under the root", () => {
    write("README.md", "[here](docs/a.md)\n");
    write("docs/a.md", "[up](../README.md)\n");
    expect(main(["--links"], root)).toBe(0);
  });
});
