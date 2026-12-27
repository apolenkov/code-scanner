import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

import { runResultReporter } from "./tools/test-run/reporter.ts";

// Git tests use their own temporary repositories, not an inherited hook environment.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) Reflect.deleteProperty(process.env, name);
}

// Shared coverage shell for every suite: the engine, the report formats and
// where the report lands are a repo-wide decision, so they live in one place.
// Package suites share coverage defaults. The core suite adds a domain floor.
// `reportsDirectory` is resolved against the merging project's root, so each
// suite still writes its own `<project>/coverage`.
export const baseConfig = defineConfig({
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
    // The last reporter fails a run with unexpected skips, todo or too few executed tests.
    reporters: [
      "default",
      ...(process.env.GITHUB_ACTIONS === "true" ? ["github-actions"] : []),
      runResultReporter(),
    ],
    // Throwaway HOME and TMPDIR per run, removed on teardown.
    globalSetup: [
      fileURLToPath(new URL("tools/test-setup/vitest-global-setup.ts", import.meta.url)),
    ],
    // A test must not reach a non-loopback host through the global fetch.
    setupFiles: [
      fileURLToPath(new URL("tools/test-setup/vitest-no-external-network.ts", import.meta.url)),
    ],
    // Compiled output must never be re-run as tests: packages emit
    // dist/**/*.test.js copies that would double-run suites and go stale.
    exclude: [...configDefaults.exclude, "**/dist/**"],
    coverage: {
      provider: "v8",
      // There is no `coverage.all`: each package sets `coverage.include`,
      // and never-loaded files inside it count as 0% in the report.
      reporter: ["text", "json-summary", "lcov", "html"],
      reportsDirectory: "./coverage",
    },
  },
});

/** Stryker only (command runner): the suites that cover the mutated modules, so a mutant run stays fast. */
export const mutationConfig = (include: string[]): ReturnType<typeof defineConfig> =>
  mergeConfig(baseConfig, defineConfig({ test: { include } }));

// Fixture builders have no production behavior to measure.
const thresholds = { statements: 90, branches: 80, functions: 90, lines: 90 };
export const packageConfig = mergeConfig(
  baseConfig,
  defineConfig({
    test: { coverage: { include: ["src/**/*.ts"], exclude: ["src/**/*.fixture.ts"], thresholds } },
  }),
);

export const coreConfig = mergeConfig(
  packageConfig,
  defineConfig({
    test: { coverage: { thresholds: { "**/src/domain/**": thresholds } } },
  }),
);
