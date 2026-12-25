// The shared code standard and the rules that this repository keeps stricter than it.
import type { ESLint, Linter } from "eslint";
import functional from "eslint-plugin-functional";
import { importX } from "eslint-plugin-import-x";
import { projectStructurePlugin } from "eslint-plugin-project-structure";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

import { folderStructureConfig } from "../folder-structure.config.ts";

const typescriptFiles = ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"];

/** Settings of tools that load a config only by its default export. */
export const defaultExportFiles: readonly string[] = [
  "apps/*/{vite,vitest}.config.ts",
  "packages/e2e/vitest.config.ts",
  "packages/e2e/vitest.live.config.ts",
  "packages/core/vitest.mutation.config.ts",
  "packages/detectors/vitest.mutation.config.ts",
  "tools/vitest.config.ts",
  "{commitlint,eslint,prettier}.config.ts",
  "eslint-config/suppression-guard.ts",
  ".dependency-cruiser.ts",
  "knip.ts",
];

// Flat config replaces the options of a rule, and other options than the shared ones would weaken
// the standard. So the stricter variant of a rule is the same rule under a second plugin name.
// These plugins declare their types without the rules.
const typescriptRules = (tseslint.plugin as ESLint.Plugin).rules ?? {};
const structureRules = (projectStructurePlugin as ESLint.Plugin).rules ?? {};
const repositoryPlugin = {
  rules: {
    "comment-regex": sonarjs.rules["comment-regex"],
    "consistent-type-imports": typescriptRules["consistent-type-imports"],
    "folder-structure": structureRules["folder-structure"],
    "naming-convention": typescriptRules["naming-convention"],
    "no-classes": functional.rules["no-classes"],
    "no-magic-numbers": typescriptRules["no-magic-numbers"],
    "restrict-template-expressions": typescriptRules["restrict-template-expressions"],
  },
} as unknown as ESLint.Plugin;

// Names produced by mechanical test splitting (a generated prefix, a zero-padded
// sequence number or a _t1 suffix) hide meaning behind numbers. Only a whole
// generated name is rejected: splitContextLines and MAX_1024 stay valid.
const mechanicalSplitNamePattern = String.raw`^(?!(?:[Ss]plit|[Cc]ase)(?:Step|Context|Object|Array|Type|Setup|Const)\d*(?:Context|Type)?$)(?!.*(?:_t\d+|[A-Za-z]0\d{2,})$).*$`;

export const stricterConfig: Linter.Config[] = [
  {
    files: typescriptFiles,
    plugins: { "import-x": importX, repository: repositoryPlugin },
    rules: {
      // Every folder with code is listed; the shared rule knows only the folders of the root.
      "repository/folder-structure": ["error", folderStructureConfig],
      // The standard allows quoted Russian with a reason; the code here needs none.
      "repository/comment-regex": [
        "error",
        {
          regularExpression: String.raw`[\u0400-\u04FF]`,
          message: "Comments must be in English.",
        },
      ],
      // The standard allows classes of errors and types such as `typeof import("…")` in tests.
      "repository/no-classes": "error",
      "repository/consistent-type-imports": "error",
      // The standard allows numbers in a template string.
      "repository/restrict-template-expressions": [
        "error",
        {
          ...{ allowAny: false, allowBoolean: false, allowNever: false },
          ...{ allowNullish: false, allowNumber: false, allowRegExp: false },
        },
      ],
      "repository/naming-convention": [
        "error",
        {
          selector: ["function", "parameter", "typeLike", "variable"],
          format: null,
          custom: { regex: mechanicalSplitNamePattern, match: true },
        },
      ],
      // Also rejects `export { config as default }`.
      "import-x/no-default-export": "error",
    },
  },
  {
    files: typescriptFiles,
    // Tests and their fixtures state sample inputs and expected results as literals.
    ignores: ["**/*.test.*", "**/*.fixture.*"],
    rules: {
      // enforceConst: a number gets its name from a `const`, never from a `let`; an index is a
      // number too.
      "repository/no-magic-numbers": ["error", { ignore: [-1, 0, 1, 2], enforceConst: true }],
    },
  },
  {
    // The other packages re-export a ready config, which is a default export too.
    files: [...defaultExportFiles, "packages/*/vitest.config.ts"],
    // Exception (import-x/no-default-export): these tools load a config only by its default export.
    rules: { "import-x/no-default-export": "off" },
  },
];
