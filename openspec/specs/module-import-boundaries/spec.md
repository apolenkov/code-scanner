# module-import-boundaries Specification

## Purpose

This spec pins down the package and layer import boundaries that ESLint checks regardless of how the path is written.

## Requirements

### Requirement: Detector package boundary

Any TypeScript module of the `packages/detectors` package, including helper scripts and tests,
MUST reach the core only through `core/src/index.ts`. Relative paths to internal modules of other
packages and to `apps` MUST be blocked. The existing restrictions between streams MUST stay.

#### Scenario: regression check

- GIVEN an import of a core internal module from a stream, a shared helper or a package script
- WHEN ESLint checks the module
- THEN the import is blocked, the core's public facade stays available.

### Requirement: Static check of relative detector types

The whole `packages/detectors` package, including tests and scripts, MUST use
static declarations for relative import types. Both ESLint passes
MUST block a relative `TSImportType` that bypasses the boundary visitors.
Platform and public package types of the test harness MUST stay allowed.

#### Scenario: A core internal type from a test or a script

- GIVEN a relative inline type import of a core internal module
- WHEN either of the two ESLint passes checks a detector test or script
- THEN the import is blocked.

#### Scenario: A public type in the test harness

- GIVEN types via `typeof import("node:fs")` and `typeof import("@codescan/core")` in a detector test
- WHEN both ESLint passes check the module
- THEN this public import form is not blocked.

### Requirement: The core does not depend on AGW

Files in `packages/core/src` without the `.test.` suffix SHALL NOT import `@codescan/detectors`. Mentions of `agw` in these files SHALL be limited to an allowlist of stored identifiers checked by a test.

#### Scenario: A new import

- **WHEN** a core file imports `@codescan/detectors`
- **THEN** the boundary test fails

### Requirement: CLI folder boundary

Modules in `apps/cli/src/central` and `apps/cli/src/pi`, except tests, MUST NOT import dashboard
server modules from `apps/cli/src/ui`. ESLint MUST block such an import regardless of how the path
is written, including a relative `import("…")` in a type and `import … = require()`.

#### Scenario: A dashboard server import from pi

- **WHEN** a module in `apps/cli/src/pi` imports `../ui/dto.js`
- **THEN** ESLint reports the `import-x/no-restricted-paths` error

#### Scenario: An inline type from the dashboard server

- **WHEN** a module in `apps/cli/src/central` declares a type via `import("../ui/dto.js")`
- **THEN** ESLint reports the `no-restricted-syntax` error
