// Configures knip: files, exports and packages that nothing uses.
import type { KnipConfig } from "knip";

const PACKAGE_SOURCES = "**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}!";
const FIXTURE_EXCLUDE = "!src/**/*.fixture.ts!";
const PACKAGE_PROJECT = [PACKAGE_SOURCES, FIXTURE_EXCLUDE];
const PACKAGE_ENTRY = "src/{index,cli,main}.{js,mjs,cjs,jsx,ts,tsx,mts,cts}!";
const UI_PROJECT = "src/**/*.{ts,tsx,css}!";
const TEST_UTILS_EXCLUDE = "!src/test-utils/**!";

const config: KnipConfig = {
  tags: ["-testOnly"],
  ignoreBinaries: ["gitleaks", "lychee", "mktemp", "uptime"],
  lefthook: false,
  ignoreExportsUsedInFile: { interface: true, type: true },
  workspaces: {
    ".": {
      entry: [
        "vitest.base.config.ts",
        "tools/*.ts!",
        "tools/demo-report/demo-runtime.ts!",
        "tools/types/**/*.d.ts",
      ],
      project: [
        "{apps,packages,tools,eslint-config}/**/*.{ts,tsx}",
        "tools/**/*.ts!",
        "!tools/**/*.test.ts!",
      ],
      ignoreDependencies: ["@commitlint/cli", "type-fest"],
    },
    "packages/detectors": {
      ignore: ["src/pi/pi-provider.fixture.ts"],
      project: PACKAGE_PROJECT,
      entry: [PACKAGE_ENTRY, "src/**/*.worker.ts!", "scripts/copy-pi-assets.ts!"],
    },
    "apps/cli": {
      ignore: ["src/pi/provider.fixture.ts"],
      entry: [PACKAGE_ENTRY, "scripts/copy-dashboard-dist.ts!", "scripts/copy-viewer-html.ts!"],
      ignoreDependencies: ["@codescan/dashboard", "@codescan/viewer"],
      project: ["src/**/*.{ts,tsx}!", TEST_UTILS_EXCLUDE, "!src/**/*.fixture.{ts,tsx}!"],
    },
    "packages/core": {
      entry: ["vitest.mutation.config.ts"],
      project: PACKAGE_PROJECT,
      ignoreDependencies: ["@stryker-mutator/command-runner"],
    },
    "packages/history": {
      ignore: ["src/stored-values.fixture.ts"],
      project: PACKAGE_PROJECT,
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
