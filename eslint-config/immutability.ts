import type { ESLint, Linter } from "eslint";
import functional from "eslint-plugin-functional";

import {
  cliRelativeImportTypeRestriction,
  importExpressionConfig,
  importExpressionRestrictions,
} from "./import-expressions.ts";
import { TEST_CONTOUR_IGNORES } from "./test-contour.ts";

const functionalPlugin = functional as unknown as ESLint.Plugin;
const mutableBindingRestriction = {
  selector: "VariableDeclaration[kind=/^(let|var)$/]",
  message:
    "Immutability regime: prefer const. A load-bearing mutable binding may keep `let` behind an inline `eslint-disable-next-line no-restricted-syntax -- <why>`.",
};

export const immutabilityConfig: Linter.Config[] = [
  ...importExpressionConfig,
  // ── Immutability regime: `let` ban for production source. ──
  // A load-bearing mutable binding — a loop counter, a lazy singleton, a
  // running accumulator a functional rewrite would only obscure — keeps its
  // `let` behind an inline
  // `// eslint-disable-next-line no-restricted-syntax -- <why>`. Tests and
  // fixtures stay imperative and are excluded.
  {
    files: ["apps/*/src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"],
    ignores: [...TEST_CONTOUR_IGNORES],
    rules: {
      "no-restricted-syntax": ["error", mutableBindingRestriction],
    },
  },
  // Keep both policies when flat config replaces the generic let-ban options.
  {
    files: [
      "packages/core/src/{domain,application}/**/*.ts",
      "packages/detectors/src/**/*.ts",
    ],
    ignores: [...TEST_CONTOUR_IGNORES],
    rules: {
      "no-restricted-syntax": [
        "error",
        mutableBindingRestriction,
        ...importExpressionRestrictions,
      ],
    },
  },
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    rules: {
      "no-restricted-syntax": [
        "error",
        mutableBindingRestriction,
        cliRelativeImportTypeRestriction,
      ],
    },
  },
  // Functional immutability applies to the pure domain layer. Application
  // orchestration, adapters and the React viewer keep their local mutation
  // idioms.
  {
    files: ["packages/core/src/domain/**/*.ts"],
    ignores: [...TEST_CONTOUR_IGNORES],
    plugins: { functional: functionalPlugin },
    rules: {
      "functional/immutable-data": [
        "error",
        { ignoreClasses: true, ignoreImmediateMutation: true },
      ],
    },
  },
];
