# repository-checks-push Specification

## Purpose

Which checks run on a branch push: the fast set over the changed packages and documents, and the
cases that run the full set instead.

## Requirements

### Requirement: Fast set on a branch push

Pre-push MUST run `pnpm check:push` and nothing else before it. For a normal branch
`check:push` MUST run: secrets and commitlint of the new commits, the types of the
changed packages and their dependents, the linter for the changed files, and the tests
of the changed packages through `--changed origin/main` with the full tests of the
dependents. Any file inside a package `src` selects that package; the repository-wide
static checks belong to the push fallback and `pnpm check:full`.

#### Scenario: A normal branch

- **WHEN** a branch changes `packages/report/src/report.ts` and is pushed to `refs/heads/topic`
- **THEN** the types, the linter over that file with both ESLint passes, the tests of
  `@codescan/report` and of the
  packages depending on it, the secret search and commitlint of the new commits run, and
  the repository-wide `standards:verify`, `ls-lint`, `format`, `spell`, `copies`,
  `unused`, the whole `typecheck` and the whole `lint` do not run

#### Scenario: A branch deletes a file

- **WHEN** a branch deletes a file inside a package `src` and is pushed to a normal branch
- **THEN** the linter takes only the changed files that still exist, and the types and the
  tests of that package still run

#### Scenario: A type error in a dependent package

- **WHEN** a core edit breaks the types of a dependent package
- **THEN** the push stops at the `typecheck:changed` step

### Requirement: Whole-tree checks for a touched package

A fast branch push that touches a package MUST also run `typecheck:tools` and `layers`.
`tools` has no package of its own and imports the package sources, and the dependency
rules span the tree, so a type check scoped to the packages misses both; a commit made
outside the pre-commit hook (a rebase, a merge) must not break them unnoticed.

#### Scenario: A package edit breaks `tools` or a layer boundary

- **WHEN** a package edit breaks the types of `tools` or a package dependency rule, and the
  commit was created outside the pre-commit hook
- **THEN** the push stops at the `typecheck:tools` or the `layers` step

#### Scenario: A documents-only branch

- **WHEN** a branch changes only documents and images
- **THEN** neither `typecheck:tools` nor `layers` runs, because no package was touched

### Requirement: Repository and document checks on a branch push

The `tools/repository` tests MUST run on every branch push. An edit to documents, images or
`openspec/` MUST add the checks `spec:check`, `repo:lint`, `docs:links`, `docs:diagrams --check`
and the tests of `tools/docs`, `tools/release` and `tools/lint/spell.test.ts`.

#### Scenario: Documents only

- **WHEN** a branch changes only Markdown, images and README and is pushed to a normal branch
- **THEN** the secrets and commitlint of the new commits,
  `spec:check`, `repo:lint`, `docs:links`, `docs:diagrams --check` and the document tests run, and
  the package tests do not run

### Requirement: Package tests that open files directly

Tests and helpers of a changed package that open files themselves MUST run on any edit of the
package, because the import graph does not show such a link. The tests of dependent packages MUST
run as the full test set of the package.

#### Scenario: A test reads a file itself

- **WHEN** a file that a test opens directly has changed
- **THEN** the test runs, even without an import

### Requirement: Fallback to the full set on a push

The push set with a printed reason (a list of up to 10 paths) MUST run on a push to `main`, a
missing `origin/main`, a Git or selection error, and a changed path outside the packages'
`src/**` that is neither a document nor an image: settings, the lockfile, `tools/`, hooks, root
files, CI schemas.

#### Scenario: Fallback

- **WHEN** a fallback reason exists
- **THEN** the full set runs

#### Scenario: Settings

- **WHEN** a branch changes `pnpm-lock.yaml` or a file in `tools/` and is pushed to a normal
  branch
- **THEN** the push set runs with a reason and the list of those paths, and the tests are not
  limited to the touched packages

### Requirement: Documents and images that tests read

A document or image that a test reads, or that lies in a test data folder (`fixtures`,
`__fixtures__`, `testdata`, snapshots, `examples/demo-*`), MUST NOT count as a document: outside
the packages' `src/**` they give the full set, inside they select their package.

#### Scenario: A document that a test reads

- **WHEN** `packages/detectors/src/pi/code-secret-scan.md` changes — a file a test reads as data
- **THEN** the full set does not run, but the package `@codescan/detectors` and its dependents
  are selected
