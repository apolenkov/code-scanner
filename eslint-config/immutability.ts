import type { ESLint, Linter } from "eslint";
import functional from "eslint-plugin-functional";

import {
  cliImportFormRestrictions,
  importExpressionConfig,
  importExpressionRestrictions,
} from "./import-expressions.ts";
import { TEST_CONTOUR_IGNORES } from "./test-contour.ts";

const functionalPlugin = functional as unknown as ESLint.Plugin;
// Module-level `let` and `var` are process-wide mutable state: every importer
// sees the writes. A `let` inside a function is a local counter or cursor,
// shares nothing, and stays allowed. `var` is banned everywhere by `no-var`.
const mutableBindingRestriction = {
  selector:
    "Program > VariableDeclaration[kind=/^(let|var)$/], Program > ExportNamedDeclaration > VariableDeclaration[kind=/^(let|var)$/]",
  message:
    "Module-level `let`/`var` is process-wide mutable state: keep it inside a function. A load-bearing exception may keep it behind an inline `eslint-disable-next-line no-restricted-syntax -- <why>`.",
};

export const immutabilityConfig: Linter.Config[] = [
  ...importExpressionConfig,
  // ── Immutability regime: no module-level `let`/`var` in production source. ──
  // Function-local `let` (a loop counter, a cursor, a running accumulator) is
  // allowed as is. A module-level mutable binding — a lazy singleton, a
  // process-wide flag — keeps its `let` behind an inline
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
        ...cliImportFormRestrictions,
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
