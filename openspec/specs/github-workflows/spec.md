# github-workflows Specification

## Purpose

The specification describes the GitHub Actions workflows: how they start, how actions are pinned,
and the makeup of CI, mutation tests and public-repository checks.

## Requirements

### Requirement: Manual start and pinned workflows

Every workflow in `.github/workflows` SHALL start only on `workflow_dispatch`; the exception is
exactly one weekly schedule in `codeql.yml` and `scorecard.yml`: once a week only the bug and
vulnerability scan starts on its own. Every external action MUST be pinned to a full SHA with a
version comment, checkout MUST NOT save the token in the repository, and dependencies MUST install
from the lockfile.

#### Scenario: Editing a workflow

- **WHEN** a workflow gains a trigger other than manual dispatch, a schedule appears outside
  `codeql.yml` and `scorecard.yml`, or those files hold anything but exactly one weekly schedule,
  or an action ends up without a full SHA
- **THEN** the test `tools/repository/workflows.test.ts` fails

### Requirement: GitHub CI checks

CI on manual dispatch (`workflow_dispatch`) SHALL check format, ESLint with a guard against
suppressions, types, build, tests with active coverage thresholds, OpenSpec and repository
hygiene. CI SHALL check local links offline when the check runs in a clean checkout. CI SHALL run
Gitleaks over the commit tree and the whole history, `pnpm audit` at the high level, a smoke test
of the built CLI and `test:ci` with Gitleaks required.

#### Scenario: Secret in the history

- **WHEN** a checked commit contains a secret that the next commit removed
- **THEN** the Gitleaks step over the history fails

#### Scenario: An error in a specification or the structure

- **WHEN** the manual CI run executes on a commit with an OpenSpec error or a `repo:lint` rule
  violation
- **THEN** the matching CI step fails

### Requirement: Manual start of mutation tests

Core mutation tests SHALL start as a separate process on manual dispatch (`workflow_dispatch`)
and in the full local set `pnpm check:full`.

#### Scenario: Manual start and the full set

- **WHEN** the workflow `mutation.yml` or `pnpm check:full` runs
- **THEN** the core mutation tests run; a normal branch push does not start them

### Requirement: CodeQL and Scorecard

CodeQL for JavaScript and TypeScript with the `security-and-quality` suite, and Scorecard, SHALL
run on manual dispatch (`workflow_dispatch`) and once a week on a schedule, only in the public
repository. GitHub actions SHALL use full SHAs.

#### Scenario: Private repository

- **WHEN** GitHub starts either process in a private repository
- **THEN** GitHub skips the job without an error and without publishing SARIF

#### Scenario: Public repository

- **WHEN** GitHub starts either process in a public repository
- **THEN** the condition allows the job to start
