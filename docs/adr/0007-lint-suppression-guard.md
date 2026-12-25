# 0007. Independent verification of linter suppressions

- Status: accepted
- Date: 2026-09-30
- Superseded: —

## Context

On the original `main` (`4f7e8ca`) a shared block of facade rules overrode
the import limits of the domain and application layers. ESLint accepted
`node:fs` in the domain. Also, a comment could switch off the rule that
forbids disabling. The cycle check only applied to `.ts`. In the interface,
two accessibility rules were switched off entirely.

## Decision

The shared ban on deep imports sits before the stricter core limits.
Relative-import boundaries stay separate. The cycle check covers `.ts` and
`.tsx`. In non-test code of the domain and application layers, accesses to
`process`, `fetch`, `require`, `module`, `crypto` and `global` are checked,
including the rule-supported forms through `globalThis`. This is a
syntactic check of the listed access forms. The application layer imports no
Node.js built-in modules: the ban covers the whole `node:*` class and the
name list from the standard `builtinModules`. Monotonic time arrives through
the required `ScanDeps.monotonicNow`: the platform clock is provided by the
CLI root, tests pass their own clock. The direct fallback call to
`node:perf_hooks` from the application layer was removed.

The domain and application layers, including their tests, use static import
declarations, including `import type`; `import()` expressions and types of
the form `import("…").Type` or `typeof import("…")` are forbidden. The same
limit applies in non-test detector code, so a dependency on a neighboring
stream must pass the boundary check. Detector tests keep the dynamic imports
needed to mock modules.

`pnpm lint` runs two passes of the existing ESLint. The first applies the
rules to the code and honors the allowed pinpoint exceptions. The second uses
the same directive policy, parses comments with `--no-inline-config` and
rejects attempts to disable a guard rule or the guard itself. No custom
comment analyzer is introduced.

In sources, inline `/* eslint … */` settings, unnamed disables and
suppressions of rules from the protected list
`eslint-config/suppressions.ts` are forbidden. All other local exceptions
require the rule and an explanation after `--`. An unused disable stays an
error.

`@ts-ignore` and `@ts-nocheck` are forbidden in both ESLint passes.
`@ts-expect-error` is allowed only in tests and their helper files, with an
explanation at least 10 characters long for a negative type check. In
production code the directive is also forbidden. The independent pass also
checks `import()` expressions and type references through `import()`: an
allowed exception for a counter cannot hide an import violation.

Both interface accessibility rules are restored from the standard `jsx-a11y`
configuration. The catalog's keyboard handler belongs to the button that
receives focus. For the `aside` in the single `file-drawer.tsx` only
`onKeyDown` is allowed: the panel delegates its children's events. The rule
stays on; the other elements and handlers are checked as before.

## Justified exceptions

- Generated builds, dependencies, local working copies and deliberately
  broken demo fixtures are excluded from the source check.
- Length, complexity and numeric-literal limits do not govern tests and their
  helper files. Type checks and test-error checks apply.
- Repeated string and numeric configuration values need no extra constants.
  Prettier does the formatting.
- JSDoc rules do not duplicate TypeScript types. The Knip tag `@testOnly` is
  allowed only in `packages/detectors/src/oss/fio/fio-rules.ts` and
  `packages/detectors/src/oss/gitleaks-report/gitleaks-report.ts`. A separate
  configuration block lists these two paths; the other files of the packages
  reject `@testOnly`. The unknown-tag check keeps its error level.
- `@codescan/dashboard` and `@codescan/viewer` are needed by the CLI for
  build order. Their pinpoint Knip exception stays: path strings to built
  assets are not package imports. The copy scripts are now declared as Knip
  entry points; the broad `apps/*/scripts/**` pattern was removed from
  `ignore`.
- The `@testOnly` tags and the `apps/dashboard/src/test-utils/` directory
  separate test exports and helpers from production. Full Knip additionally
  checks usage in tests.
- `skipLibCheck` stays in the shared configuration: with it off, the
  installed `tinypool@2.2.0` references a missing `TransferListItem` export
  and an undeclared `Worker` in its own declarations under
  `@types/node@26.4.0`. This is a reproduced declaration incompatibility of
  the dependency. Checks of our own code stay strict. The root
  `tsconfig.json` checks tool configuration and the own declaration in
  `tools/types/`; there `skipLibCheck: true` because
  `eslint-plugin-project-structure` references a non-exportable
  `typescript-eslint` declaration. Third-party declarations are not patched
  over with local type stubs.
- Local suppressions for counters, lifecycle, the golden SHA-256, terminal
  control characters, safe Git lookup in `PATH` and synchronous stubs of
  async ports keep narrow scope and an explanation. These directives do not
  disable the core import limits or the rules from the protected list
  `eslint-config/suppressions.ts`.

## Alternatives

A full ban on all disable comments would force rewriting counters and
life cycles for form's sake, or move every exception into configuration. That
fixes no observable behavior. One ordinary directive check can still be turned
off by its own comment.

## Consequences

The editor shows violations of the same policy, and the mandatory command
verifies it with an independent pass. Rules and configuration exceptions are
reviewed like code. Regression probes run real ESLint on known-invalid and
valid inputs; they do not compare configuration text with an expected
string. These probes confirm the listed bypass scenarios, not the safety of
arbitrary executable code.
