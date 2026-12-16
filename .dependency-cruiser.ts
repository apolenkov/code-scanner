// Rules of module dependencies for dependency-cruiser: no runtime cycles, no working code on tests,
// no Node modules in browser code. Layer boundaries live in eslint-config/boundaries.ts, the single
// source for module-import-boundaries.
import type { IConfiguration } from "dependency-cruiser";

const BROWSER_CODE = "^apps/(viewer|dashboard)/src/";

const config: IConfiguration = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "A layer depends only on the layers below it, so modules form no cycle.",
      from: {},
      to: { circular: true },
    },
    {
      name: "browser-without-node",
      severity: "error",
      comment: "Code that runs in the browser takes no Node module.",
      // The contrast test reads the stylesheet from disk under Node.
      from: { path: BROWSER_CODE, pathNot: String.raw`^apps/viewer/src/token-contrast\.test\.ts$` },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "code-without-tests",
      severity: "error",
      comment: "Working code does not import a test.",
      from: {},
      to: { path: String.raw`\.test\.tsx?$` },
    },
  ],
  options: {
    // Exception: type-only cycles across the existing type graph do not affect ESM load order;
    // runtime value cycles are forbidden here and by eslint import-x/no-cycle.
    tsPreCompilationDeps: false,
    tsConfig: { fileName: "tsconfig.base.json" },
    // Exception: installed packages and build output are not our modules.
    doNotFollow: { path: "node_modules" },
    // Exception: build output is generated from the sources checked here.
    exclude: { path: "(^|/)(dist|coverage)/" },
  },
};

export default config;
