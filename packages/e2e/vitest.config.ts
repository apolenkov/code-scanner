import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "../../vitest.base.config.ts";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      // The opt-in suites (live canary, scale smoke, recall live and compare)
      // belong to vitest.live.config.ts: here they could only skip. The base
      // exclude (dist copies) is repeated so the list also stands alone.
      exclude: [
        ...configDefaults.exclude,
        "**/dist/**",
        "src/live-canary.test.ts",
        "src/scale-smoke.test.ts",
        "src/recall/recall-live.test.ts",
        "src/recall/recall-compare.test.ts",
      ],
      coverage: {
        exclude: ["src/**/*.fixture.ts"],
      },
    },
  }),
);
