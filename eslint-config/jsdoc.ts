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
  "jsdoc/require-jsdoc": "off",
  "jsdoc/require-param": "off",
  "jsdoc/require-param-description": "off",
  "jsdoc/require-param-name": "off",
  "jsdoc/require-param-type": "off",
  "jsdoc/require-returns": "off",
  "jsdoc/require-returns-description": "off",
  "jsdoc/require-returns-type": "off",
  "jsdoc/require-returns-check": "off",
  "jsdoc/require-yields": "off",
  "jsdoc/require-yields-check": "off",
  "jsdoc/require-property": "off",
  "jsdoc/require-property-description": "off",
  "jsdoc/require-property-name": "off",
  "jsdoc/require-property-type": "off",
  "jsdoc/require-next-type": "off",
  "jsdoc/require-throws-type": "off",
  "jsdoc/check-param-names": [
    "error",
    { checkDestructured: false, enableFixer: false },
  ],
  "jsdoc/check-tag-names": "error",
  "jsdoc/check-alignment": "off",
  "jsdoc/multiline-blocks": "off",
  "jsdoc/escape-inline-tags": "off",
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
      "packages/detectors/src/oss/fio-rules.ts",
      "packages/detectors/src/oss/gitleaks-report.ts",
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
