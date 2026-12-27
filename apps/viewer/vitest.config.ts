// Vitest configuration for the viewer package.
import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "../../vitest.base.config.ts";

export default mergeConfig(
  baseConfig,
  defineConfig({
    resolve: { conditions: ["browser", "source"] },
    test: {
      environment: "jsdom",
      coverage: {
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/*.test.{ts,tsx}"],
        thresholds: { statements: 90, branches: 80, functions: 90, lines: 90 },
      },
    },
  }),
);
