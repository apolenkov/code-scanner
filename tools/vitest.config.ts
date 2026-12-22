// Vitest configuration for the tools test suite.
import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "../vitest.base.config.js";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      coverage: {
        include: ["tools/**/*.ts"],
        // Tests, the vitest global setup (test infrastructure itself) and
        // ambient type declarations carry no production behaviour.
        exclude: [
          "tools/**/*.test.ts",
          "tools/**/*.fixture.ts",
          "tools/test-setup/vitest-global-setup.ts",
          "tools/**/*.d.ts",
          "tools/vitest.config.ts",
        ],
        thresholds: { statements: 90, branches: 80, functions: 90, lines: 90 },
      },
    },
  }),
);
