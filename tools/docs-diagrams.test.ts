import { existsSync } from "node:fs";
import { dirname } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { main, missingBrowserMessage } from "./docs-diagrams.js";

const BROWSER = "/cache/chrome-headless-shell/chrome-headless-shell";

const deps = (
  browserExists: boolean,
  render: (outFile: `${string}.md`) => Promise<void>,
) => ({
  browserPath: () => Promise.resolve(BROWSER),
  exists: (path: string) => browserExists && path === BROWSER,
  render,
  error: vi.fn<(message: string) => void>(),
});

describe("missingBrowserMessage", () => {
  it("names the searched path, the install command and the override variable", () => {
    const message = missingBrowserMessage(BROWSER);
    expect(message).toContain(BROWSER);
    expect(message).toContain(
      "pnpm exec puppeteer browsers install chrome-headless-shell",
    );
    expect(message).toContain("PUPPETEER_EXECUTABLE_PATH");
  });
});

describe("main", () => {
  it("stops before rendering when the browser is missing", async () => {
    const render = vi.fn(() => Promise.resolve());
    const d = deps(false, render);
    await expect(main([], d)).resolves.toBe(1);
    expect(render).not.toHaveBeenCalled();
    expect(d.error).toHaveBeenCalledWith(missingBrowserMessage(BROWSER));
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
