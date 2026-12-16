import type { Linter } from "eslint";

import { detectorImportTests } from "./test-contour.ts";

// Architectural imports must use statically checked declarations, including
// type imports. Inline/dynamic imports bypass the boundary rule visitors.
export const importExpressionRestrictions = [
  {
    selector: "ImportExpression",
    message: "Use static import declarations checked by module-import-boundaries, never import().",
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
    selector: 'TSImportEqualsDeclaration[moduleReference.type="TSExternalModuleReference"]',
    message:
      "Use static import declarations, not import = require(), so module-import-boundaries can check them.",
  },
];

export const relativeDetectorTypeRestriction = {
  selector: String.raw`TSImportType[source.value=/^\./]`,
  message:
    "Use static import type declarations for relative detector imports so module-import-boundaries can check them.",
};

export const importExpressionConfig: Linter.Config[] = [
  {
    files: ["packages/detectors/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", relativeDetectorTypeRestriction],
    },
  },
  // The normal and guard passes both disable inline configuration, so the
  // CLI inline type cannot be hidden behind a local suppression.
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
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
    // These mocks load modules after installing doubles or use external type queries.
    ignores: detectorImportTests,
    rules: {
      "no-restricted-syntax": ["error", ...importExpressionRestrictions],
    },
  },
];
