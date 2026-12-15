import vitest from "@vitest/eslint-plugin";
import type { ESLint, Linter } from "eslint";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

import type {} from "../tools/types/eslint-plugin-jsx-a11y.d.ts";

const reactHooksPlugin = reactHooks as unknown as ESLint.Plugin;

/** Preset entry, or undefined when a plugin upgrade renames or drops it:
 * reading it through a bare assertion would make the config load die with a
 * TypeError instead of a clear message. */
const recommendedInteractionRule = jsxA11y.configs.recommended.rules[
  "jsx-a11y/no-noninteractive-element-interactions"
] as ["error", Record<string, string[]>] | undefined;

const unrestrictedTestContourRules: Linter.RulesRecord = {
  "max-lines": "off",
  "max-lines-per-function": "off",
  complexity: "off",
  "sonarjs/cognitive-complexity": "off",
  "sonarjs/no-nested-functions": "off",
  "@typescript-eslint/no-magic-numbers": "off",
};

export const overrideConfig: Linter.Config[] = [
  {
    files: ["**/*.config.ts", "eslint-config/*.ts"],
    rules: {
      "max-lines": "off",
      complexity: "off",
      // Config knobs (ports, thresholds, rule options) ARE the named values —
      // lifting them to consts above adds indirection, not clarity. Same for
      // repeated path/glob literals in override lists.
      "@typescript-eslint/no-magic-numbers": "off",
      "sonarjs/no-duplicate-string": "off",
    },
  },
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
      "jsx-a11y/no-noninteractive-tabindex": ["error", { roles: ["group", "region"] }],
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
    files: ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/*.spec.tsx", "**/__tests__/**"],
    // jsx-a11y is registered here because the relaxations below reference its
    // rules by name even outside apps/viewer.
    plugins: { vitest, "jsx-a11y": jsxA11y },
    rules: {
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
      ...Object.fromEntries(
        Object.keys(jsxA11y.configs.recommended.rules).map((rule) => [rule, "off"]),
      ),
      // Tests have no size, function-length or complexity budgets. Their
      // quality is behavioral: useful assertions, deterministic isolation and
      // correctness-specific lint, not production structure metrics.
      ...unrestrictedTestContourRules,
      // Test literals (fixture counts, expected values, dates) are the
      // assertion itself — naming each one adds noise, not meaning.
      "@typescript-eslint/no-magic-numbers": "off",
      // Test fixtures legitimately embed fake IPs and fake secrets (audit-log
      // samples, dummy credentials). The rules stay `error` in src; tests are
      // exempt by design.
      "sonarjs/no-hardcoded-ip": "off",
      "sonarjs/hardcoded-secret-signatures": "off",
      // Firings inherent to test code (the rules stay `error` in src): http://
      // fixtures for local collectors/IP URLs; intentional undefined args for
      // input-boundary checks; idiomatic duplicate wrappers; bare .sort() in
      // test assertions.
      "sonarjs/no-clear-text-protocols": "off",
      "sonarjs/no-undefined-argument": "off",
      "sonarjs/no-identical-functions": "off",
      "sonarjs/no-alphabetical-sort": "off",
      // Repeated fixture strings are the test's vocabulary — lifting them to
      // consts obscures what each assertion literally checks.
      "sonarjs/no-duplicate-string": "off",
    },
  },
  // Non-test-named support code is part of the same unrestricted contour.
  {
    files: [
      "apps/*/src/test-utils/**",
      "packages/*/src/test-utils/**",
      "**/__fixtures__/**",
      "**/fixture/**",
      "**/fixtures/**",
      "**/*-harness.{ts,tsx}",
      "**/*.fixture.{ts,tsx}",
      "**/*.fixtures.{ts,tsx}",
      "**/*-fixture.{ts,tsx}",
      "**/*-test-fixture.{ts,tsx}",
    ],
    rules: {
      ...unrestrictedTestContourRules,
      "@typescript-eslint/no-magic-numbers": "off",
      "sonarjs/no-hardcoded-ip": "off",
      "sonarjs/hardcoded-secret-signatures": "off",
      "sonarjs/no-clear-text-protocols": "off",
      "sonarjs/no-undefined-argument": "off",
      "sonarjs/no-identical-functions": "off",
      "sonarjs/no-alphabetical-sort": "off",
      // Test fragments moved to fixture modules keep the test vocabulary.
      "sonarjs/no-duplicate-string": "off",
    },
  },
];
