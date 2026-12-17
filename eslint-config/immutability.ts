import type { Linter } from "eslint";

import { namedColorRestriction } from "./core.ts";
import {
  cliImportFormRestrictions,
  detectorImportTests,
  importExpressionConfig,
  importExpressionRestrictions,
  relativeDetectorTypeRestriction,
} from "./import-expressions.ts";

// Module-level `let` and `var` are process-wide mutable state: every importer
// sees the writes. A `let` inside a function is a local counter or cursor,
// shares nothing, and stays allowed. `var` is banned everywhere by `no-var`.
const mutableBindingRestriction = {
  selector:
    "Program > VariableDeclaration[kind=/^(let|var)$/], Program > ExportNamedDeclaration > VariableDeclaration[kind=/^(let|var)$/]",
  message:
    "Module-level `let`/`var` is process-wide mutable state: keep it inside a function. Load-bearing exceptions live in eslint-config/exceptions.ts, not in inline suppressions.",
};

// Guard against copying an accumulator on every step. No installed plugin
// rule catches this pattern (unicorn's no-array-reduce bans reduce
// altogether); a local no-restricted-syntax guard keeps the quadratic copy
// out while allowing a local mutable accumulator.
const ACCUMULATOR_COPY_MESSAGE =
  "Do not copy the accumulator on every step: spread/new Map/new Set in a reduce callback or loop makes the pass quadratic. Build the result in one pass or accumulate into a local mutable array/Map/Set.";

const loopSelectors = [
  "ForStatement",
  "ForOfStatement",
  "ForInStatement",
  "WhileStatement",
  "DoWhileStatement",
];
const reduceCallbacks = ["ArrowFunctionExpression", "FunctionExpression"];

const copySelectors = (scope: string): readonly string[] => [
  `${scope} SpreadElement`,
  `${scope} NewExpression[callee.name=/^(Map|Set)$/]`,
  `${scope} CallExpression[callee.property.name='concat']`,
  `${scope} CallExpression[callee.object.name='Object'][callee.property.name='assign']`,
];

const reduceScopes = reduceCallbacks.flatMap((callback) =>
  [
    "CallExpression[callee.property.name='reduce']",
    "CallExpression[callee.property.name='reduceRight']",
  ].map((call) => `${call} ${callback}`),
);

const accumulatorCopySelectors: readonly {
  readonly selector: string;
  readonly message: string;
}[] = [...reduceScopes, ...loopSelectors].flatMap((scope) =>
  copySelectors(scope).map((selector) => ({ selector, message: ACCUMULATOR_COPY_MESSAGE })),
);

export const immutabilityConfig: Linter.Config[] = [
  ...importExpressionConfig,
  // ── Immutability regime: no module-level `let`/`var` in production source. ──
  // Function-local `let` (a loop counter, a cursor, a running accumulator) is
  // allowed as is. A module-level mutable binding — a lazy singleton, a
  // process-wide flag — needs a scoped entry in eslint-config/exceptions.ts.

  {
    files: ["apps/*/src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        namedColorRestriction,
        mutableBindingRestriction,
        ...accumulatorCopySelectors,
      ],
    },
  },
  // Preserve the relative type import guard when the generic syntax rule replaces it.
  {
    files: ["packages/detectors/src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        namedColorRestriction,
        mutableBindingRestriction,
        relativeDetectorTypeRestriction,
        ...accumulatorCopySelectors,
      ],
    },
  },
  // Keep both policies when flat config replaces the generic let-ban options.
  {
    files: ["packages/core/src/{domain,application}/**/*.ts", "packages/detectors/src/**/*.ts"],
    // These mocks load modules after installing doubles or use external type queries.
    ignores: detectorImportTests,
    rules: {
      "no-restricted-syntax": [
        "error",
        namedColorRestriction,
        mutableBindingRestriction,
        ...importExpressionRestrictions,
        ...accumulatorCopySelectors,
      ],
    },
  },
  {
    files: ["apps/cli/src/{central,pi}/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        namedColorRestriction,
        mutableBindingRestriction,
        ...cliImportFormRestrictions,
        ...accumulatorCopySelectors,
      ],
    },
  },
  // The accumulator-copy guard also covers the tool scripts and root configs.
  {
    files: ["tools/**/*.ts", "eslint-config/*.ts"],
    rules: {
      "no-restricted-syntax": ["error", namedColorRestriction, ...accumulatorCopySelectors],
    },
  },
];
