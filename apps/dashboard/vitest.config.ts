import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "../../vitest.base.config.ts";

export default mergeConfig(
  baseConfig,
  defineConfig({
    resolve: { conditions: ["source"] },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test-utils/setup.ts"],
      coverage: {
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.fixture.{ts,tsx}", "src/test-utils/**"],
        thresholds: { statements: 90, branches: 80, functions: 90, lines: 90 },
      },
    },
  }),
);
