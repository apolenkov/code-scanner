// The opt-in suites — the live canary and the measured scans — run only through
// the scripts that set their switches (scale-smoke, recall:compare, recall:live,
// test:live). The default suite excludes these files, so a regular run collects
// nothing it would skip; a run of this config without the switch skips, and the
// run result reporter rejects an unlisted skip — the reminder to use the script.
import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "../../vitest.base.config.ts";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      include: [
        "src/live-canary.test.ts",
        "src/scale-smoke.test.ts",
        "src/recall/recall-live.test.ts",
        "src/recall/recall-compare.test.ts",
      ],
    },
  }),
);
