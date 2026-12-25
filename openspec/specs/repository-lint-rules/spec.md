# repository-lint-rules Specification

## Purpose

This spec describes the ESLint rules on local mutable state (the ban on `let` and `var` at a module's top level and on parameter assignment in production code) and on disabled tests.

## Requirements

### Requirement: Mutable state in production code

The `no-restricted-syntax` rule MUST forbid `let` and `var` at a module's top level in the
production code of apps and packages, because such state is shared by the whole process. Inside a
function, loops, `let` and mutation of local arrays, `Map` and `Set` MUST be allowed without an
exception comment. Assignment to parameters and their fields MUST be forbidden by
`no-param-reassign` with `props: true`; classes and `this` MUST stay forbidden. `var` MUST stay
forbidden everywhere.

#### Scenario: a local counter

- **WHEN** a function declares `let` and changes it in a loop
- **THEN** ESLint reports no violation

#### Scenario: module state

- **WHEN** a module declares `let` at the top level
- **THEN** ESLint reports a `no-restricted-syntax` violation

#### Scenario: var in a function

- **WHEN** a function declares `var`
- **THEN** ESLint rejects the declaration with the `no-var` rule

### Requirement: Ban on disabled tests

ESLint MUST reject in test files of all directories `only`, `todo`, `skip`, the `only`, `skip` and
`todo` options, test registration under `if`, a ternary and logical operators (all of this in
chains of any depth, for example `it.skipIf(c).concurrent.each(cases)`) and the remaining patterns
of the shared list `standards/test-syntax.ts`. Consumer: a project contributor.

#### Scenario: a test disabled by an option or todo

- **WHEN** a test file contains `test.todo("x")` or `test("x", { skip: true }, fn)`
- **THEN** ESLint rejects it with the `test-syntax/banned` rule
