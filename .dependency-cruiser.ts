// Rules of module dependencies for dependency-cruiser: no cycles, no working code on tests.
import type { IConfiguration } from "dependency-cruiser";

const TEST_CODE = String.raw`(\.(test|fixture)\.tsx?$|/test-utils/|/test/)`;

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
      name: "code-without-tests",
      severity: "error",
      comment: "Working code does not import a test.",
      from: { pathNot: TEST_CODE },
      to: { path: String.raw`\.test\.tsx?$` },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    // Exception: installed packages and build output are not our modules.
    doNotFollow: { path: "node_modules" },
    // Exception: build output is generated from the sources checked here.
    exclude: { path: "(^|/)(dist|coverage)/" },
  },
};

export default config;
