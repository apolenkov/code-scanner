// Configures knip: files, exports and packages that nothing uses.
import type { KnipConfig } from "knip";

const PACKAGE_SOURCES = "**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}!";
// The production graph has no test entry points for fixtures or test utilities.
const FIXTURE_EXCLUDE = "!src/**/*.fixture.ts!";
const PACKAGE_PROJECT = [PACKAGE_SOURCES, FIXTURE_EXCLUDE];
const PACKAGE_ENTRY = "src/{index,cli,main}.{js,mjs,cjs,jsx,ts,tsx,mts,cts}!";
const UI_PROJECT = "src/**/*.{ts,tsx,css}!";
const TEST_UTILS_EXCLUDE = "!src/test-utils/**!";

const config: KnipConfig = {
  // Production analysis cannot see consumers in test suites.
  tags: ["-testOnly"],
  // CI installs the external Rust link checker.
  ignoreBinaries: ["lychee"],
  // Public signatures reference these types within their defining modules.
  ignoreExportsUsedInFile: { interface: true, type: true },
  // The shared standard exports parts that other repositories connect.
  ignoreIssues: { "standards/**": ["exports"] },
  workspaces: {
    ".": {
      entry: [
        "vitest.base.config.ts",
        "tools/vitest.config.ts!",
        "tools/demo/{demo,demo-runtime}.ts!",
        "tools/docs/{docs-diagrams,docs-en,docs-stale-terms,lang-check}.ts!",
        "tools/lint/structure-check.ts!",
        "tools/release/{cli-smoke,release-tarball}.ts!",
        "tools/test-setup/{vitest-global-setup,vitest-no-external-network}.ts!",
        "tools/types/**/*.d.ts",
      ],
      project: [
        "{apps,packages,tools,eslint-config}/**/*.{ts,tsx}",
        "standards/**/*.ts",
        "tools/**/*.ts!",
      ],
      // Mermaid declarations import RequiredDeep from type-fest.
      ignoreDependencies: ["type-fest"],
    },
    "packages/detectors": {
      project: PACKAGE_PROJECT,
      entry: [
        PACKAGE_ENTRY,
        "src/**/*.worker.ts!",
        "scripts/copy-pi-assets.ts!",
        "vitest.mutation.config.ts",
      ],
    },
    "apps/cli": {
      entry: [PACKAGE_ENTRY, "scripts/copy-dashboard-dist.ts!", "scripts/copy-viewer-html.ts!"],
      // CLI build scripts copy both compiled applications as static assets.
      ignoreDependencies: ["@codescan/dashboard", "@codescan/viewer"],
      project: ["src/**/*.{ts,tsx}!", TEST_UTILS_EXCLUDE, "!src/**/*.fixture.{ts,tsx}!"],
    },
    "packages/core": {
      entry: ["vitest.mutation.config.ts"],
      project: PACKAGE_PROJECT,
      // Stryker resolves its built-in command runner by name.
      ignoreDependencies: ["@stryker-mutator/command-runner"],
    },
    "packages/history": {
      project: PACKAGE_PROJECT,
    },
    // The opt-in suites config is passed as `--config` inside the package scripts, and
    // the scripts are no input to the production graph, so it is a declared entry.
    "packages/e2e": {
      entry: [PACKAGE_ENTRY, "vitest.live.config.ts!"],
    },
    "packages/report": {
      project: PACKAGE_PROJECT,
    },
    "apps/viewer": {
      project: [UI_PROJECT, TEST_UTILS_EXCLUDE],
    },
    "apps/dashboard": {
      project: [UI_PROJECT, TEST_UTILS_EXCLUDE, "!src/**/*.fixture.{ts,tsx}!"],
    },
  },
};

export default config;
