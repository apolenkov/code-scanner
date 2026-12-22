import vitest from "@vitest/eslint-plugin";
import type { ESLint, Linter, Rule } from "eslint";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

import { testSyntaxRules } from "../standards/test-syntax.ts";
import type {} from "../tools/types/eslint-plugin-jsx-a11y.d.ts";

const reactHooksPlugin = reactHooks as unknown as ESLint.Plugin;

/** Preset entry, or undefined when a plugin upgrade renames or drops it:
 * reading it through a bare assertion would make the config load die with a
 * TypeError instead of a clear message. */
const recommendedInteractionRule = jsxA11y.configs.recommended.rules[
  "jsx-a11y/no-noninteractive-element-interactions"
] as ["error", Record<string, string[]>] | undefined;

const sharedTestContourRules: Linter.RulesRecord = {
  // Large scenario suites share fixture setup across related assertions.
  "max-lines": "off",
  // Fixture counts and dates are the literal assertion inputs.
  "@typescript-eslint/no-magic-numbers": "off",
  // These assertions compare sorted string sets without a custom order.
  "sonarjs/no-alphabetical-sort": "off",
  // Repeated literals identify the same fixture across independent cases.
  "sonarjs/no-duplicate-string": "off",
};

// Banned test patterns: the shared list of standards/test-syntax.ts (only, todo, silent or
// unconditional skips, tests registered under if or a ternary) and its chained vitest spellings.
const root = "/^(test|it|describe|suite)$/";
const modifier = "/^(only|todo)$/";
const option = "/^(only|skip|todo)$/";
// Chains such as it.concurrent.only() or it.skipIf(condition).only(): the shared list sees one level.
const chainedModifier = [
  "callee.object.object.name",
  "callee.object.object.object.name",
  "callee.object.callee.object.name",
]
  .map((path) => `[${path}=${root}]`)
  .join(", ");
// it.concurrent(name, options), it.each(cases)(name, options): the shared list sees it(name, options).
const chainedCall = [
  "callee.object.name",
  "callee.object.object.name",
  "callee.callee.object.name",
  "callee.callee.object.object.name",
  "callee.callee.object.callee.object.name",
  "callee.tag.object.name",
]
  .map((path) => `[${path}=${root}]`)
  .join(", ");

const chainedRules = [
  {
    selector: `CallExpression:matches(${chainedModifier})[callee.property.name=${modifier}]`,
    message: "Do not use only or todo on tests; keep the test running or remove it.",
  },
  {
    selector: `CallExpression:matches(${chainedCall}) > ObjectExpression > Property:matches([key.name=${option}], [key.value=${option}]):not([value.type='Literal'][value.value=false])`,
    message: "Do not pass only, skip or todo options to tests; keep the test running or remove it.",
  },
];

// A rule of its own: flat config replaces the options of no-restricted-syntax in every layer,
// so sharing that name would drop either the layer lists or these bans.
const bannedTestSyntax: Rule.RuleModule = {
  meta: { type: "problem", schema: [] },
  create: (context) =>
    Object.fromEntries(
      [...testSyntaxRules, ...chainedRules].map(({ selector, message }) => [
        selector,
        (node: Rule.Node) => {
          context.report({ node, message });
        },
      ]),
    ),
};

export const overrideConfig: Linter.Config[] = [
  // React surface: the report viewer and the dashboard are the only
  // React code in the repo, so react/jsx-a11y/react-hooks are
  // scoped to apps/{viewer,dashboard} instead of the base block.
  {
    files: ["apps/viewer/**/*.{ts,tsx}", "apps/dashboard/**/*.{ts,tsx}"],
    plugins: {
      react,
      "jsx-a11y": jsxA11y,
      "react-hooks": reactHooksPlugin,
    },
    settings: { react: { version: "detect" } },
    rules: {
      // React rules enforced at error.
      "react/jsx-no-useless-fragment": "error",
      "react/no-array-index-key": "error",
      "react/no-danger": "error",

      // jsx-a11y accessibility rules (recommended preset).
      ...jsxA11y.configs.recommended.rules,
      "jsx-a11y/no-noninteractive-tabindex": ["error", { roles: [] }],
      // Full v7 recommended preset: the classic two rules plus the
      // React-Compiler-powered diagnostics (purity, set-state-in-effect,
      // immutability, refs, …).
      ...reactHooks.configs.recommended.rules,
      "react-hooks/exhaustive-deps": "error",
      // Destructure hooks that bundle refs with data; deliberate render-time
      // ref bridges carry a reasoned per-site disable.
      "react-hooks/refs": "error",
      // Effect-owned external sync and timer choreography require a reasoned
      // per-site disable.
      "react-hooks/set-state-in-effect": "error",
      // Known gap of eslint-plugin-react-hooks 7.1.1: the compiler diagnostics
      // skip a file whose only components are wrapped in memo or forwardRef.
      // Not in the recommended preset: hooks passed around or swapped as
      // values, and invalid JavaScript the compiler analysis rejects.
      "react-hooks/hooks": "error",
      "react-hooks/syntax": "error",
    },
  },
  {
    files: [
      "apps/dashboard/src/components/live-region/phase-log.tsx",
      "apps/viewer/src/finding-details/findings-table.tsx",
    ],
    // Keyboard users need focus on these scrollable regions to scroll them.
    rules: { "jsx-a11y/no-noninteractive-tabindex": ["error", { roles: ["region"] }] },
  },
  // The focused drawer and its descendants share Escape handling. Preserve
  // the complementary landmark and exempt only its delegated key handler.
  {
    files: ["apps/viewer/src/file-drawer.tsx"],
    rules: {
      "jsx-a11y/no-noninteractive-element-interactions": [
        "error",
        {
          ...recommendedInteractionRule?.[1],
          aside: ["onKeyDown"],
        },
      ],
    },
  },
  // Tests keep type-aware safety and correctness checks, but product-only
  // structure/style budgets must not steer test design or product delivery.
  {
    // Fixtures that hold real expect calls follow the same test rules.
    files: [
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.spec.ts",
      "**/*.spec.tsx",
      "**/__tests__/**",
      "**/*.fixture.ts",
      "**/*.fixture.tsx",
    ],
    plugins: { vitest, "test-syntax": { rules: { banned: bannedTestSyntax } } },
    rules: {
      "test-syntax/banned": "error",
      // `expect(mock.method)` is the whole point of a spy assertion, but the
      // base rule cannot tell it from a genuine `this`-losing method capture,
      // so it demanded a disable at every site. The vitest rule understands
      // `expect` calls and flags everything else — a stricter check than a
      // blanket suppression.
      "@typescript-eslint/unbound-method": "off",
      "vitest/unbound-method": "error",
      // Keep only failure-prevention rules; preference/style rules belong to
      // production code quality, not the test contour.
      "vitest/no-done-callback": "error",
      "vitest/no-duplicate-hooks": "error",
      // `.only` fails the run under CI but only reports a skip locally, so this
      // moves the failure to the editor.
      "vitest/no-focused-tests": "error",
      "vitest/no-identical-title": "error",
      "vitest/no-interpolation-in-snapshots": "error",
      "vitest/no-mocks-import": "error",
      // An expect outside a test body runs at collection time, so a failure
      // takes the whole file down with no test attributed to it.
      "vitest/no-standalone-expect": "error",
      "vitest/require-awaited-expect-poll": "error",
      "vitest/require-local-test-context-for-concurrent-snapshots": "error",
      "vitest/valid-describe-callback": "error",
      "vitest/valid-expect-in-promise": "error",
    },
  },
  {
    files: [
      "apps/cli/src/serve.test.ts",
      "apps/cli/src/ui/cache-warning/context-refusals.test.ts",
      "apps/cli/src/ui/export/export-content.test.ts",
      "apps/cli/src/ui/scan-deps/security.test.ts",
      "apps/cli/src/ui/scan-deps/server.test.ts",
      "packages/detectors/src/agw/agw-transport/agw.client.test.ts",
      "tools/release-archive/stop-list.test.ts",
    ],
    rules: {
      // These tests exercise explicit HTTP input, including rejection of insecure URLs.
      "sonarjs/no-clear-text-protocols": "off",
    },
  },
  {
    files: ["**/*.test.{ts,tsx}", "**/*.fixture.{ts,tsx}"],
    rules: { ...sharedTestContourRules },
  },
];
