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
          // the floor is the same 90/80/90/90 as the package, today it
          // sits at 100/100/100/100.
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
