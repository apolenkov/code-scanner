// Diagram gate: renders the Mermaid diagrams of docs/architecture.md with
// mermaid-cli, which needs a headless browser. Run via `pnpm docs:diagrams`.
// With `--check` only the browser is verified, so pre-push can fail in seconds
// instead of after the long checks.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { run } from "@mermaid-js/mermaid-cli";
import puppeteer from "puppeteer";

const INSTALL_COMMAND =
  "pnpm exec puppeteer browsers install chrome-headless-shell";
const DIAGRAM_SOURCE = "docs/architecture.md";

export interface Deps {
  readonly browserPath: () => Promise<string>;
  readonly exists: (path: string) => boolean;
  readonly render: (outFile: `${string}.md`) => Promise<void>;
  readonly error: (message: string) => void;
}

export const missingBrowserMessage = (browserPath: string): string =>
  [
    `docs:diagrams: no headless browser at ${browserPath}`,
    `Install it once: ${INSTALL_COMMAND}`,
    "  (it goes to ~/.cache/puppeteer; PUPPETEER_CACHE_DIR moves that cache)",
    "or point PUPPETEER_EXECUTABLE_PATH at an installed Chrome or Chromium.",
  ].join("\n");

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Returns the exit code: 1 when the browser is missing or the render fails. */
export const main = async (
  args: readonly string[],
  deps: Deps,
): Promise<number> => {
  const browser = await deps.browserPath();
  if (!deps.exists(browser)) {
    deps.error(missingBrowserMessage(browser));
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
const renderWithMermaidCli = (outFile: `${string}.md`): Promise<void> =>
  run(DIAGRAM_SOURCE, outFile, {
    quiet: true,
    puppeteerConfig: {
      headless: "shell",
      args: ["--no-sandbox", "--disable-gpu"],
    },
  });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2), {
    // mermaid-cli launches the headless shell, so ask puppeteer for that path.
    browserPath: () => puppeteer.executablePath({ headless: "shell" }),
    exists: existsSync,
    render: renderWithMermaidCli,
    error: (message) => {
      console.error(message);
    },
  });
  if (code !== 0) process.exit(code);
}
