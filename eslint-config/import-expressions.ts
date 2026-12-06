import type { Linter } from "eslint";

import { TEST_CONTOUR_IGNORES } from "./test-contour.ts";

// Architectural imports must use statically checked declarations, including
// type imports. Inline/dynamic imports bypass the boundary rule visitors.
export const importExpressionRestrictions = [
  {
    selector: "ImportExpression",
    message:
      "Use static import declarations checked by module-import-boundaries, never import().",
  },
  {
    selector: "TSImportType",
    message:
      "Use named import type declarations checked by module-import-boundaries, never inline import types.",
  },
];

// apps/cli/src/central and pi keep out of ui/ through an import-x zone; a
// relative inline import type or an import = require() would slip past it.
export const cliImportFormRestrictions = [
  {
    selector: String.raw`TSImportType[source.value=/^\./]`,
    message:
      "Use static import type declarations for relative CLI imports so module-import-boundaries can check them.",
  },
  {
    selector:
      'TSImportEqualsDeclaration[moduleReference.type="TSExternalModuleReference"]',
    message:
      "Use static import declarations, not import = require(), so module-import-boundaries can check them.",
  },
];

export const importExpressionConfig: Linter.Config[] = [
  {
    files: ["packages/detectors/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: String.raw`TSImportType[source.value=/^\./]`,
          message:
            "Use static import type declarations for relative detector imports so module-import-boundaries can check them.",
        },
      ],
    },
  },
  // The guard pass loads this config with inline comments disabled, so a
  // local eslint-disable cannot hide the CLI inline type either.
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    rules: {
      "no-restricted-syntax": ["error", ...cliImportFormRestrictions],
    },
  },
  {
    files: ["packages/core/src/{domain,application}/**/*.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...importExpressionRestrictions],
    },
  },
  {
    files: ["packages/detectors/src/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    rules: {
      "no-restricted-syntax": ["error", ...importExpressionRestrictions],
    },
  },
];
