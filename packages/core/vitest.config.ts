import { defineConfig, mergeConfig } from "vitest/config";

import baseConfig from "../../vitest.base.config.ts";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      coverage: {
        include: ["src/**/*.ts"],
        exclude: ["src/**/*.fixture.ts"],
        thresholds: {
          statements: 90,
          branches: 80,
          functions: 90,
          lines: 90,
          // Pure domain code carries no I/O to compensate for gaps —
          // keep the same floor as the package even for defensive branches.
          "**/src/domain/**": {
            statements: 90,
            branches: 80,
            functions: 90,
            lines: 90,
          },
        },
      },
    },
  }),
);
