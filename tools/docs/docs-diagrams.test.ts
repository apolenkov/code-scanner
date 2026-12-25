// Tests for the Mermaid diagram gate.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  DIAGRAM_SOURCES,
  errorText,
  isFile,
  main,
  missingBrowserMessage,
} from "./docs-diagrams.js";

const BROWSER = "/cache/chrome-headless-shell/chrome-headless-shell";

const deps = (
  browserExists: boolean,
  render: (outFile: `${string}.md`) => Promise<void>,
  override?: string,
) => ({
  browserPath: () => Promise.resolve(BROWSER),
  override,
  isFile: (path: string) => browserExists && path === BROWSER,
  render,
  error: vi.fn<(message: string) => void>(),
});

describe("DIAGRAM_SOURCES", () => {
  it("lists every document under docs/ that has a Mermaid diagram", () => {
    const docs = join(import.meta.dirname, "..", "..", "docs");
    const withDiagrams = readdirSync(docs, {
      recursive: true,
      encoding: "utf8",
    })
      .filter((file) => file.endsWith(".md"))
      .filter((file) => readFileSync(join(docs, file), "utf8").includes("```mermaid"))
      .map((file) => `docs/${file}`);
    expect(withDiagrams.toSorted((a, b) => a.localeCompare(b))).toEqual(
      [...DIAGRAM_SOURCES].toSorted((a, b) => a.localeCompare(b)),
    );
  });
});

describe("missingBrowserMessage", () => {
  it("names the searched path, the install command and the override variable", () => {
    const message = missingBrowserMessage(BROWSER, undefined);
    expect(message).toContain(BROWSER);
    expect(message).toContain("pnpm exec puppeteer browsers install chrome-headless-shell");
    expect(message).toContain("PUPPETEER_EXECUTABLE_PATH");
  });
});

describe("missingBrowserMessage with a bad PUPPETEER_EXECUTABLE_PATH", () => {
  it("blames the variable and does not suggest an install that it would hide", () => {
    const message = missingBrowserMessage("/bad/chrome", "/bad/chrome");
    expect(message).toContain(
      "PUPPETEER_EXECUTABLE_PATH points at /bad/chrome, which is not a file",
    );
    expect(message).toContain("unset the variable");
    expect(message).not.toContain("Install it once");
    expect(message.indexOf("pnpm exec puppeteer")).toBeGreaterThan(
      message.indexOf("unset the variable"),
    );
  });

  it("ignores an empty override", () => {
    expect(missingBrowserMessage(BROWSER, "")).toBe(missingBrowserMessage(BROWSER, undefined));
  });
});

describe("isFile", () => {
  it("accepts a file and rejects a directory and a missing path", () => {
    const dir = mkdtempSync(join(tmpdir(), "docs-diagrams-isfile-"));
    try {
      const file = join(dir, "browser");
      writeFileSync(file, "");
      expect(isFile(file)).toBe(true);
      expect(isFile(dir)).toBe(false);
      expect(isFile(join(dir, "missing"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("errorText", () => {
  it("drops browser trace frames and keeps the parse error", () => {
    const error = new Error(
      [
        "Parse error on line 2:",
        "...chart TD  A -->",
        "---------------^",
        "Expecting 'AMP', got 'DOUBLECIRCLESTART'",
        "Parser.parseError (https://mermaid-cli-intercept.invalid/chunk.mjs:1561:21)",
        "Parser.parse (https://mermaid-cli-intercept.invalid/chunk.mjs:1633:16)",
      ].join("\n"),
    );
    expect(errorText(error)).toBe(
      [
        "Parse error on line 2:",
        "...chart TD  A -->",
        "---------------^",
        "Expecting 'AMP', got 'DOUBLECIRCLESTART'",
      ].join("\n"),
    );
  });

  it("stringifies a value that is not an Error", () => {
    expect(errorText("plain")).toBe("plain");
  });
});

describe("main", () => {
  it("stops before rendering when the browser is missing", async () => {
    const render = vi.fn(() => Promise.resolve());
    const d = deps(false, render);
    await expect(main([], d)).resolves.toBe(1);
    expect(render).not.toHaveBeenCalled();
    expect(d.error).toHaveBeenCalledWith(missingBrowserMessage(BROWSER, undefined));
  });

  it("passes the override to the message", async () => {
    const render = vi.fn(() => Promise.resolve());
    const d = deps(false, render, "/bad/chrome");
    await expect(main(["--check"], d)).resolves.toBe(1);
    expect(d.error).toHaveBeenCalledWith(missingBrowserMessage(BROWSER, "/bad/chrome"));
  });

  it("only checks the browser with --check", async () => {
    const render = vi.fn(() => Promise.resolve());
    const missing = deps(false, render);
    await expect(main(["--check"], missing)).resolves.toBe(1);
    expect(missing.error).toHaveBeenCalledOnce();
    const present = deps(true, render);
    await expect(main(["--check"], present)).resolves.toBe(0);
    expect(present.error).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });
});

describe("main rendering", () => {
  it("renders into a temporary directory and removes it afterwards", async () => {
    const existedDuringRender = vi.fn<(existed: boolean) => void>();
    const outFiles = vi.fn<(outFile: string) => void>();
    const d = deps(true, (outFile) => {
      outFiles(outFile);
      existedDuringRender(existsSync(dirname(outFile)));
      return Promise.resolve();
    });
    await expect(main([], d)).resolves.toBe(0);
    expect(existedDuringRender).toHaveBeenCalledWith(true);
    const outFile = String(outFiles.mock.calls[0]?.[0]);
    expect(outFile.endsWith("out.md")).toBe(true);
    expect(existsSync(dirname(outFile))).toBe(false);
  });
});

describe("main when the renderer fails", () => {
  it("reports the error, exits 1 and removes the temporary directory", async () => {
    const outFiles = vi.fn<(outFile: string) => void>();
    const d = deps(true, (outFile) => {
      outFiles(outFile);
      return Promise.reject(new Error("render failed"));
    });
    await expect(main([], d)).resolves.toBe(1);
    expect(d.error).toHaveBeenCalledWith("docs:diagrams: render failed");
    const outFile = String(outFiles.mock.calls[0]?.[0]);
    expect(existsSync(dirname(outFile))).toBe(false);
  });
});
