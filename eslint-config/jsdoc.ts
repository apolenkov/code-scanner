// JSDoc rule family — one cohesive policy module for published-package
// exports. Kept out of eslint.config.ts so the lint policy hub stays a
// composition root instead of one file owning every family's rules.

import type { Linter } from "eslint";
import jsdoc from "eslint-plugin-jsdoc";

// TypeScript-flavored recommended as a base, then re-tuned for "strict
// presence, zero tag overhead": a short contract block on published-package
// exports; no @param/@returns/@types (TS already carries those). Correctness
// rules (tag names, param names when tags exist) stay on.
const jsdocRecommendedTs = jsdoc.configs["flat/recommended-typescript"] as {
  readonly rules: Linter.RulesRecord;
};

const correctnessRules: Linter.RulesRecord = {
  ...jsdocRecommendedTs.rules,
  "jsdoc/require-jsdoc": "error",
  // TypeScript declares parameter names and types on each signature.
  "jsdoc/require-param": "off",
  "jsdoc/require-param-description": "error",
  "jsdoc/require-param-name": "error",
  "jsdoc/require-param-type": "error",
  // TypeScript declares return types on each signature.
  "jsdoc/require-returns": "off",
  "jsdoc/require-returns-description": "error",
  "jsdoc/require-returns-type": "error",
  "jsdoc/require-returns-check": "error",
  "jsdoc/require-yields": "error",
  "jsdoc/require-yields-check": "error",
  "jsdoc/require-property": "error",
  "jsdoc/require-property-description": "error",
  "jsdoc/require-property-name": "error",
  "jsdoc/require-property-type": "error",
  "jsdoc/require-next-type": "error",
  "jsdoc/require-throws-type": "error",
  "jsdoc/check-param-names": ["error", { enableFixer: false }],
  "jsdoc/check-tag-names": "error",
  "jsdoc/check-alignment": "error",
  // Existing contract summaries begin on the opening line in hundreds of blocks.
  "jsdoc/multiline-blocks": "off",
  "jsdoc/escape-inline-tags": "error",
};

export const jsdocConfig: Linter.Config[] = [
  // Correctness rules apply to every package source file: a malformed doc
  // block is a defect wherever it lands.
  {
    files: ["packages/*/src/**/*.ts"],
    plugins: { jsdoc },
    rules: correctnessRules,
  },
  // Knip test-only exports live in these two files; keep unknown tags
  // rejected everywhere else, including neighboring files and tests.
  {
    files: [
      "packages/detectors/src/oss/fio/fio-rules.ts",
      "packages/detectors/src/oss/gitleaks-report/gitleaks-report.ts",
    ],
    rules: {
      "jsdoc/check-tag-names": ["error", { definedTags: ["testOnly"] }],
    },
  },
  // Presence: every export on a package's public barrel needs a short
  // /** contract */. Param/return tags stay optional because TypeScript owns
  // those shapes. enableFixer false — never inject bare @param tags via
  // eslint --fix. publicOnly — file-private helpers free. Internal files and
  // apps are outside this published-package contract.
  {
    files: [
      "packages/core/src/index.ts",
      "packages/detectors/src/index.ts",
      "packages/history/src/index.ts",
      "packages/report/src/index.ts",
    ],
    plugins: { jsdoc },
    rules: {
      "jsdoc/require-jsdoc": [
        "error",
        {
          publicOnly: true,
          require: {
            FunctionDeclaration: true,
            MethodDefinition: true,
            ClassDeclaration: true,
            ArrowFunctionExpression: true,
            FunctionExpression: true,
          },
          contexts: [
            "ExportNamedDeclaration > VariableDeclaration",
            "ExportNamedDeclaration > TSInterfaceDeclaration",
            "ExportNamedDeclaration > TSTypeAliasDeclaration",
            "ExportNamedDeclaration > TSEnumDeclaration",
          ],
          enableFixer: false,
        },
      ],
    },
  },
];
