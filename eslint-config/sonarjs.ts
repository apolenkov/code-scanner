// SonarJS rule family — one cohesive policy module. Kept out of
// eslint.config.ts so the lint policy hub stays a composition root instead of
// one file owning every family's rule selection.

import type { Linter } from "eslint";
import sonarjs from "eslint-plugin-sonarjs";

// The recommended preset ships as a loose union; narrow it to the rules/settings
// shape we spread so the type-aware lint stays clean.
const sonarjsConfigs = sonarjs.configs as Readonly<Record<string, unknown>>;
const recommendedPreset = sonarjsConfigs.recommended;
if (recommendedPreset === undefined) {
  throw new Error("eslint-plugin-sonarjs: recommended config is missing");
}
const sonarjsRecommended = recommendedPreset as {
  readonly rules: Linter.RulesRecord;
  readonly settings: NonNullable<Linter.Config["settings"]>;
};

// Full recommended ruleset enabled; the rules that the shared standard also has follow it with the
// options of the standard. Intentional exceptions are documented at their rule entry.
export const sonarjsConfig: Linter.Config = {
  files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs}"],
  plugins: { sonarjs },
  settings: sonarjsRecommended.settings,
  rules: {
    ...sonarjsRecommended.rules,
    "sonarjs/todo-tag": "error",
    "sonarjs/no-unused-vars": "error",
    "sonarjs/deprecation": "error",
    "sonarjs/prefer-read-only-props": "error",
    "sonarjs/no-nested-conditional": "error",
    "sonarjs/no-nested-functions": "error",
    "sonarjs/no-hardcoded-ip": "error",
    "sonarjs/no-alphabetical-sort": "error",
    "sonarjs/no-os-command-from-path": "error",
    "sonarjs/no-nested-template-literals": "error",
    "sonarjs/use-type-alias": "error",
    "sonarjs/no-misleading-array-reverse": "error",
    "sonarjs/no-redundant-optional": "error",
    "sonarjs/no-unused-collection": "error",
    "sonarjs/public-static-readonly": "error",
    "sonarjs/no-invariant-returns": "error",
    "sonarjs/no-async-constructor": "error",
    "sonarjs/function-return-type": "error",
    "sonarjs/void-use": "error",
    "sonarjs/no-identical-functions": "error",
    "sonarjs/no-undefined-argument": "error",
  },
};
