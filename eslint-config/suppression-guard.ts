import type { Linter } from "eslint";
import tseslint from "typescript-eslint";

import { sourceIgnoreConfig } from "./core.ts";
import { importExpressionConfig } from "./restricted-syntax.ts";
import { suppressionConfig, typeDirectiveConfig } from "./suppressions.ts";

// Parse source comments without applying them. No typed product rules run in
// this pass: justified local exceptions still belong to the normal lint pass.
const suppressionGuardConfig: Linter.Config[] = [
  sourceIgnoreConfig,
  {
    files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    languageOptions: { parser: tseslint.parser },
  },
  suppressionConfig,
  ...typeDirectiveConfig,
  ...importExpressionConfig,
];

export default suppressionGuardConfig;
