// Diagram gate: renders the Mermaid diagrams of the architecture documents with
// mermaid-cli, which needs a headless browser. Run via `pnpm docs:diagrams`.
// With `--check` only the browser is verified, so pre-push can fail in seconds
// instead of after the long checks.
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { run } from "@mermaid-js/mermaid-cli";
import puppeteer from "puppeteer";

const INSTALL_COMMAND = "pnpm exec puppeteer browsers install chrome-headless-shell";
export const DIAGRAM_SOURCES = [
  "docs/architecture/architecture.md",
  "docs/architecture/architecture-diagrams.md",
  "docs/architecture/dashboard-scan-management.md",
] as const;

// A trace frame ends in `:line:column` with an optional closing parenthesis.
const TRACE_FRAME = /:\d+:\d+\)?$/;

export interface Deps {
  readonly browserPath: () => Promise<string>;
  /** The value of PUPPETEER_EXECUTABLE_PATH, when the caller set one. */
  readonly override: string | undefined;
  readonly isFile: (path: string) => boolean;
  readonly render: (outFile: `${string}.md`) => Promise<void>;
  readonly error: (message: string) => void;
}

export const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

export const missingBrowserMessage = (browserPath: string, override: string | undefined): string =>
  override === undefined || override === ""
    ? [
        `docs:diagrams: no headless browser at ${browserPath}`,
        `Install it once: ${INSTALL_COMMAND}`,
        "  (it goes to ~/.cache/puppeteer; PUPPETEER_CACHE_DIR moves that cache)",
        "or point PUPPETEER_EXECUTABLE_PATH at an installed Chrome or Chromium.",
      ].join("\n")
    : [
        `docs:diagrams: PUPPETEER_EXECUTABLE_PATH points at ${browserPath}, which is not a file.`,
        "Fix the path, or unset the variable to use the browser that this command installs:",
        `  ${INSTALL_COMMAND}`,
      ].join("\n");

/** The error text without the browser-side trace frames mermaid-cli appends. */
export const errorText = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error))
    .split("\n")
    .filter((line) => !TRACE_FRAME.test(line))
    .join("\n");

/** Returns the exit code: 1 when the browser is missing or the render fails. */
export const main = async (args: readonly string[], deps: Deps): Promise<number> => {
  const browser = await deps.browserPath();
  if (!deps.isFile(browser)) {
    deps.error(missingBrowserMessage(browser, deps.override));
    return 1;
  }
  if (args.includes("--check")) return 0;
  const outDir = mkdtempSync(join(tmpdir(), "docs-diagrams-"));
  try {
    await deps.render(`${join(outDir, "out")}.md`);
    return 0;
  } catch (error) {
    deps.error(`docs:diagrams: ${errorText(error)}`);
    return 1;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
};

// Sandbox-less flags for CI-style hosts; the browser itself comes from puppeteer.
const renderWithMermaidCli = async (outFile: `${string}.md`): Promise<void> => {
  await Promise.all(
    DIAGRAM_SOURCES.map((source, index) =>
      run(source, `${outFile.replace(/\.md$/, "")}-${String(index)}.md`, {
        quiet: true,
        puppeteerConfig: {
          headless: "shell",
          args: ["--no-sandbox", "--disable-gpu"],
        },
      }),
    ),
  );
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2), {
    // mermaid-cli launches the headless shell, so ask puppeteer for that path.
    browserPath: () => puppeteer.executablePath({ headless: "shell" }),
    override: process.env.PUPPETEER_EXECUTABLE_PATH,
    isFile,
    render: renderWithMermaidCli,
    error: (message) => {
      console.error(message);
    },
  });
  if (code !== 0) process.exit(code);
}
