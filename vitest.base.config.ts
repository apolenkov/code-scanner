import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig } from "vitest/config";

// Shared coverage shell for every suite: the engine, the report formats and
// where the report lands are a repo-wide decision, so they live in one place.
// What each suite measures (`include`/`exclude`) and how strict it is
// (`thresholds`) stays in that suite's own config — they differ on purpose.
// `reportsDirectory` is resolved against the merging project's root, so each
// suite still writes its own `<project>/coverage`.
export default defineConfig({
  ssr: {
    resolve: {
      // Workspace packages ship conditional exports: "source" →
      // ./src/index.ts for dev/test resolution, "default" → compiled
      // dist for the built CLI. Vitest resolves deps through the SSR
      // pipeline — pin "source" so tests never run against a stale build.
      conditions: ["source"],
    },
  },
  test: {
    // CI exceeded the 5 s default once (tests in two files took ~5.2 s
    // within the same ~5 s window; the retry passed). The cause was not
    // measured; 30 s is a margin, not a derived bound. Races are fixed in
    // tests, not by this timeout.
    testTimeout: 30_000,
    // Throwaway HOME and TMPDIR per run, removed on teardown.
    globalSetup: [
      fileURLToPath(new URL("tools/vitest-global-setup.ts", import.meta.url)),
    ],
    // A test must not reach a non-loopback host through the global fetch.
    setupFiles: [
      fileURLToPath(
        new URL("tools/vitest-no-external-network.ts", import.meta.url),
      ),
    ],
    // Compiled output must never be re-run as tests: packages emit
    // dist/**/*.test.js copies that would double-run suites and go stale.
    exclude: [...configDefaults.exclude, "**/dist/**"],
    coverage: {
      provider: "v8",
      // Vitest 4 dropped `coverage.all`: each package sets `coverage.include`,
      // and never-loaded files inside it count as 0% in the report.
      reporter: ["text", "json-summary", "lcov", "html"],
      reportsDirectory: "./coverage",
    },
  },
});
