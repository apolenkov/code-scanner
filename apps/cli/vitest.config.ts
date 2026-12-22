import { defineConfig, mergeConfig } from "vitest/config";

import { packageConfig } from "../../vitest.base.config.ts";

export default mergeConfig(
  packageConfig,
  defineConfig({
    test: { coverage: { exclude: ["src/**/*.test.ts", "src/test-utils/**"] } },
  }),
);
