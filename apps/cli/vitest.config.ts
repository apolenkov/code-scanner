import { defineConfig, mergeConfig } from "vitest/config";

import baseConfig from "../../vitest.base.config.ts";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      coverage: {
        include: ["src/**/*.ts"],
        exclude: ["src/**/*.test.ts", "src/**/*.fixture.ts", "src/test-utils/**"],
        thresholds: { statements: 90, branches: 80, functions: 90, lines: 90 },
      },
    },
  }),
);
