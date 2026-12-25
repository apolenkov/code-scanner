# repository-checks-push Specification

## Purpose

Which checks run on a branch push: the fast set over the changed packages and documents, and the
cases that run the full set instead.

## Requirements

### Requirement: Fast set on a branch push

Pre-push MUST first start the repository-wide static checks by script name: `standards:verify`,
`ls-lint`, `format`, `spell`, `copies`, `layers`, `unused`, `typecheck` and `lint`. Then
`pnpm check:push` MUST run: for a normal branch — secrets and commitlint of the new commits
`origin/main..HEAD`, and the tests of the changed packages through `--changed origin/main` with
the full tests of the dependents. Any file inside a package `src` selects that package.

#### Scenario: A normal branch

- **WHEN** a branch changes `packages/report/src/report.ts` and is pushed to `refs/heads/topic`
- **THEN** the repository static checks, the tests of `@codescan/report` and of the packages
  depending on it, the secret search and commitlint of the new commits run

#### Scenario: A type error in a dependent package

- **WHEN** a core edit breaks the types of a dependent package
- **THEN** the push stops at the `typecheck` step

### Requirement: Repository and document checks on a branch push

The `tools/repository` tests MUST run on every branch push. An edit to documents, images or
`openspec/` MUST add the checks `spec:check`, `repo:lint`, `docs:links`, `docs:diagrams --check`
and the tests of `tools/docs`, `tools/release` and `tools/lint/spell.test.ts`.

#### Scenario: Documents only

- **WHEN** a branch changes only Markdown, images and README and is pushed to a normal branch
- **THEN** after the static checks, the secrets and commitlint of the new commits,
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
