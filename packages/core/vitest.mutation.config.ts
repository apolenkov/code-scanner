import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "../../vitest.base.config.ts";

// Stryker pilot only (command runner): the suites of the mutated modules, so a
// mutant run stays fast. Tests of other files that touch them are left out.
export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      include: [
        "src/application/**/{fusion,masking}*.test.ts",
        "src/application/**/{fusion,masking}*/**/*.test.ts",
      ],
    },
  }),
);
