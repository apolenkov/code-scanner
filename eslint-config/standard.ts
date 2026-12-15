// The repository-wide TypeScript code standard: functional style, small functions, typed edges.
import { defineConfig } from "eslint/config";
import functional from "eslint-plugin-functional";
import { importX } from "eslint-plugin-import-x";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

// Names produced by mechanical test splitting (a generated prefix, a zero-padded
// sequence number or a _t1 suffix) hide meaning behind numbers. Only a whole
// generated name is rejected: splitContextLines and MAX_1024 stay valid.
const mechanicalSplitNamePattern = String.raw`^(?!(?:[Ss]plit|[Cc]ase)(?:Step|Context|Object|Array|Type|Setup|Const)\d*(?:Context|Type)?$)(?!.*(?:_t\d+|[A-Za-z]0\d{2,})$).*$`;

export const standardConfig = defineConfig(
  {
    files: ["**/*.ts", "**/*.tsx"],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    plugins: {
      functional,
      "import-x": importX,
      "simple-import-sort": simpleImportSort,
      sonarjs,
    },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-ignore": true, "ts-nocheck": true, "ts-expect-error": true, "ts-check": false },
      ],
      "no-warning-comments": ["error", { terms: ["prettier-ignore"], location: "anywhere" }],
      "functional/no-loop-statements": "error",
      "functional/no-let": "error",
      "functional/immutable-data": "error",
      "functional/no-classes": "error",
      "functional/no-this-expressions": "error",
      "no-continue": "error",
      "no-labels": "error",
      "sonarjs/cognitive-complexity": ["error", 5],
      "max-lines-per-function": ["error", { max: 30, skipBlankLines: true, skipComments: true }],
      "max-depth": ["error", 2],
      "max-params": ["error", 3],
      "no-nested-ternary": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/naming-convention": [
        "error",
        {
          selector: ["function", "typeLike", "parameter", "variable"],
          // Exception: sha256/assertSha256/cp1251 are established domain
          // identifiers from origin/main (hash and legacy encoding names), not
          // split sequence numbers. A `filter` entry has highest priority.
          filter: { regex: "^(?:sha256|assertSha256|cp1251)$", match: true },
          format: null,
        },
        {
          selector: "function",
          format: ["camelCase"],
          custom: { regex: mechanicalSplitNamePattern, match: true },
        },
        {
          selector: "typeLike",
          format: ["PascalCase"],
          custom: { regex: mechanicalSplitNamePattern, match: true },
        },
        {
          selector: "parameter",
          format: null,
          custom: { regex: mechanicalSplitNamePattern, match: true },
        },
        {
          selector: "variable",
          format: null,
          custom: { regex: mechanicalSplitNamePattern, match: true },
        },
      ],
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
      // A separate rule, so the no-restricted-syntax lists of the layer configs stay in force.
      "import-x/no-default-export": "error",
    },
  },
  {
    files: ["apps/viewer/src/test-utils/stub-scroll.ts"],
    // Exception (functional/immutable-data): jsdom has no scrollIntoView, so a test can only add it
    // to Element.prototype.
    rules: { "functional/immutable-data": "off" },
  },
  {
    files: [
      "**/*.config.ts",
      "eslint-config/suppression-guard.ts",
      ".dependency-cruiser.ts",
      "knip.ts",
    ],
    // Exception (import-x/no-default-export): these tools load a config only by its default export.
    rules: { "import-x/no-default-export": "off" },
  },
);
