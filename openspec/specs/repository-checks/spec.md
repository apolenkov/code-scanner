# repository-checks Specification

## Purpose

The specification describes the local repository checks: safe collection of tests, exact
synthetic-data exclusions in the secret search, hook checks, push selection, private names and
the front-page documents.

## Requirements

### Requirement: Exclusions when collecting tests

The shared Vitest configuration MUST keep the default exclusions of the installed test runner and
additionally exclude `dist`.

#### Scenario: regression check

- GIVEN tests with the same names in `src`, `.git`, `node_modules` and `dist`
- WHEN Vitest collects the test set
- THEN only the tests of the sources run.

### Requirement: Exclusions only for synthetic values

The repository's Gitleaks self-check MUST suppress only exact synthetic values in approved
fixtures. Exclusions by path, rule, and line number alone without binding to a value MUST NOT
be used. Historical exclusions with a commit SHA are allowed.

#### Scenario: regression check

- GIVEN a synthetic value is replaced with another recognizable token in the same line
- WHEN the Gitleaks self-check runs
- THEN the new token is detected and the original fixture creates no finding.

### Requirement: Evidence of test sandbox leftovers

E2E MUST give Vitest a TMPDIR (mkdtemp, `cs-e2e-run-*` in the system tmpdir). It MUST then look
for E2E leftovers only in TMPDIR and `TMPDIR/codescan-test-root-*/tmp`, without following links
or entering foreign trees. Outside TMPDIR it MUST NOT read, count, or delete anything.

#### Scenario: Leftovers

- **WHEN** E2E leftovers exist
- **THEN** keep TMPDIR, print its path and the leftover paths, and return 1 when Vitest succeeded

#### Scenario: A foreign run

- **WHEN** the leftovers are outside
- **THEN** ignore them

#### Scenario: Clean

- **WHEN** there are no leftovers
- **THEN** remove TMPDIR and return the Vitest code

#### Scenario: Failure

- **WHEN** Vitest returned a code other than 0
- **THEN** return the same code and report the leftovers

### Requirement: Commit checks on staged files

Pre-commit MUST run `gitleaks git --pre-commit --staged`, `prettier --check`, both ESLint passes
and `cspell` over staged changes only, and `ls-lint` over all file names. Types MUST be checked
only in the touched packages, their dependents and `tools`. The full `typecheck` MUST NOT run in
pre-commit: on a fast branch push a package edit runs `typecheck:changed` and `typecheck:tools`,
and the full `typecheck` belongs to the full set. `commit-msg` MUST run commitlint on the
message.

#### Scenario: Committing changed files

- **WHEN** an edited TypeScript file and a Markdown file are added to the index
- **THEN** pre-commit checks format, lint and spelling on the staged files only, checks types in
  the affected packages, does not run the full `typecheck`, and `commit-msg` checks the message
  with commitlint

#### Scenario: The type check per hook

- **WHEN** a commit or a fast branch push needs the types of a touched package
- **THEN** pre-commit runs `typecheck:staged`, `typecheck:root` and `typecheck:tools`, the fast
  branch push runs `typecheck:changed` and `typecheck:tools`, and neither runs the full
  `typecheck`

### Requirement: A clean tree before pushing

`check:push` MUST, before selecting packages, compare the index and the bytes on disk with the
exact checked commit for tracked files, including for manual `check:full` without push refs.
Assume-unchanged and skip-worktree index flags MUST stop the check rather than hide a difference. Staged or unstaged differences, a Git error and untracked non-ignored files MUST
stop the push with a list and the advice to commit or stash; the rule also holds for the full set.

#### Scenario: Alternate Git context

- **WHEN** an update uses a different index or worktree, or an intent-to-add entry
- **THEN** the comparison MUST reject the update, accept equivalent linked worktree paths
  and compare original objects even if replacement refs exist

#### Scenario: A fix outside a commit

- **WHEN** HEAD fails a test while the fix is only on disk or in the index
- **THEN** pre-push stops before the checks and names the file

#### Scenario: A hidden tracked change or a manual full check

- **WHEN** a tracked file differs from the checked commit, including with no push refs, or an
  assume-unchanged or skip-worktree flag is present
- **THEN** the check stops before running checks and explains the dirty file or index flag

#### Scenario: A clone without file modes

- **WHEN** `core.fileMode` is `false` and only the execute permission on disk differs from the commit
- **THEN** the file counts as unchanged, as in `git status`; a changed index mode, file type or
  bytes still stop the push

#### Scenario: An untracked file

- **WHEN** the repository has an untracked non-ignored file
- **THEN** pre-push stops and lists it

### Requirement: Commitlint without origin/main

Without `origin/main` the full set MUST run commitlint of the last commit (`--last`), with the
choice explained by a comment in the code; a clean clone without `origin/main` MUST pass.

#### Scenario: A clone without origin/main

- **WHEN** `pnpm check:full` runs in a clean clone without `origin/main`
- **THEN** commitlint checks the last commit and passes on a correct message

### Requirement: HEAD match, deletions and empty input

The pushed commit MUST match the checked `HEAD`; annotated tags MUST be dereferenced to a commit,
otherwise pre-push MUST stop the push. On a push of only branch deletions `check:push` MUST finish
successfully without its checks. On any push the hook runs `check:push` and nothing else
before it.
An empty file list MUST NOT disable the hook. The hook MUST read stdin without waiting and
pass empty stdin explicitly to the runner as no outgoing updates.

#### Scenario: No outgoing updates

- **WHEN** the hook explicitly passes empty input or only deletions
- **THEN** the runner MUST return success even with untracked files, while manual checks
  without hook input MUST still compare the index and working tree

#### Scenario: Commit mismatch

- **WHEN** the pushed commit differs from the checked `HEAD`
- **THEN** `check:push` fails and starts none of its checks

#### Scenario: Branch deletion

- **WHEN** a push contains only a branch deletion
- **THEN** `check:push` starts no checks and finishes successfully

### Requirement: Full local set before merge

`pnpm check:full` MUST run the full local set and be required before a merge. The set MUST keep
all previous checks: the diagrams browser as the first step, Gitleaks over the tree and the
history, commitlint, audit, format, lint, types, `layers`, `copies`, OpenSpec, `repo:lint`, the
build, the CLI smoke, tests with coverage, mutation, links, diagrams and scale-smoke.

#### Scenario: The full set contains the heavy checks

- **WHEN** `pnpm check:full` runs
- **THEN** `docs:diagrams --check`, Gitleaks, commitlint, audit, format, lint, types, `layers`,
  `copies`, OpenSpec, `repo:lint`, the build, the CLI smoke, `test:ci` with Gitleaks, mutation,
  links, diagrams, online lychee and scale-smoke run; without the diagrams browser the run stops
  at the first step

### Requirement: A quiet phase for the measured scale-smoke

The measured scale-smoke MUST run in a phase that holds no other step, after the build
consumers, so its throughput budget measures the scanner and not the load of the shared
runner pool.

#### Scenario: Scale-smoke shares no phase

- **WHEN** the full set or the push set runs
- **THEN** scale-smoke starts only after the earlier phases finish, and no other step runs
  beside it

### Requirement: Full set on a pre-push fallback

For `main`, a missing `origin/main` and other fallback reasons, pre-push MUST run every
`pnpm check:full` check except mutation. The static checks run once, inside `check:push`
itself. Within a phase `typecheck`, `lint`, `test:ci` and `docs:diagrams` MUST each run alone;
the other steps share the parallel pool.

#### Scenario: Fallback to the full set

- **WHEN** pre-push received a fallback reason from `tools/checks/selection.ts`
- **THEN** all steps of `pnpm check:full` except mutation run, each in its phase: `typecheck`,
  `lint`, `test:ci` and `docs:diagrams` one at a time, the others in parallel

### Requirement: License and GitHub files

The `license` field of every package and the root LICENSE file SHALL name MIT; packages have no
separate LICENSE files, and the release archive SHALL contain a copy of the root one. The
repository SHALL contain a CODEOWNERS for the owner, PR and issue templates and a link to a
private vulnerability reporting channel.

#### Scenario: Reporting a vulnerability

- **WHEN** a contributor reads the security policy or opens the issue chooser
- **THEN** they see a link to create a private report on GitHub

### Requirement: README content

README SHALL explain what the scanner is for, show a quick start with a local check and link to
the documentation, the contribution rules, the security policy and the MIT license.

#### Scenario: A reader runs the demo

- **WHEN** a reader takes the commands from the quick start
- **THEN** they can build the project and run the local synthetic demo with the oss stream

#### Scenario: A reader without Russian

- **WHEN** a reader without Russian opens the repository
- **THEN** `README.md` is written in English and links to its Russian copy `README.ru.md`, and the
  rest of the documentation is English

### Requirement: Demo and architecture images

If README uses images, each SHALL have an alternate description and take less than 400 KB. The
architecture diagram SHALL be reachable from the documentation.

#### Scenario: Capturing the shots

- **WHEN** an author runs the local demo and opens its HTML reports over `file://`
- **THEN** 1280 × 720 shots with synthetic data can be taken without starting a server

#### Scenario: A visitor sees the report without installing

- **WHEN** a visitor opens the README on GitHub
- **THEN** before the quick start they see a GIF of the synthetic report in two states: before
  the fixes and after them

### Requirement: The private-name check reads a list outside the repository

The test `tools/repository/stop-list.test.ts` MUST take the name list from
`CODESCAN_PRIVATE_IDENTIFIERS`, otherwise from `~/.config/code-scanner/private-identifiers.json`.
The format is a JSON array of non-empty strings with no extra fields; a path inside the repository
MUST NOT be supported, spaces and a symbolic link MUST be supported. Consumer: a project
contributor.

#### Scenario: invalid file

- **WHEN** the file is missing at an explicit path, unreadable, empty, not JSON, not an array,
  contains an empty string, is an empty array or has extra fields
- **THEN** the test fails without the file content in the message

### Requirement: Validate private names before scanning

Every entry MUST match its own text under the same normalization and boundary
rules as the repository check. The loader MUST reject the entire list if an
entry cannot match, identifying its one-based position without disclosing its
value or the list path.

#### Scenario: Unsupported punctuation

- **WHEN** the second entry contains an unsupported separator
- **THEN** the list fails validation at item 2 before any files are checked

### Requirement: Skipping the check without an identifier list

Without the variable and the default file the test SHALL report a skip in one line and not fail,
including under `CI=true`. With `CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1`, or an explicit path
without the file, the test MUST fail. On a match the test prints the entry number and `path:line`
without the name or the content. Consumer: a project contributor.

#### Scenario: no file

- **WHEN** the variable is unset, the default file is absent and the requirement is not 1
- **THEN** the test is skipped with one line giving the reason, without the path

#### Scenario: no file but required

- **WHEN** the file is absent and the requirement is 1, or a path was set to a missing file
- **THEN** the test fails naming the variable, without the path

#### Scenario: a match

- **WHEN** the file contains a listed name
- **THEN** the test fails, printing the entry number and `path:line` without the name

#### Scenario: Unicode and a long segmented identifier

- **WHEN** a listed name uses non-Latin letters or canonically equivalent Unicode sequences, or
  has more than 10,000 separated parts
- **THEN** matching uses complete normalized name parts without recursion, reports the entry
  number and line and redacts a matching file or folder name before printing the path

### Requirement: A full-set variable for private names

The full set (`pnpm check:full`) MUST pass the `CODESCAN_PRIVATE_IDENTIFIERS`
path to the `test:ci` step, and, without the variable but with a
`~/.config/code-scanner` directory, the default path from the real HOME: tests run under a
temporary HOME. `CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1` is set only when that directory exists.
The fast plans that run before a push pass the same variables to their `test:repository` step,
which the full set runs inside `test:ci`. Consumer: a project contributor.

#### Scenario: The list directory exists

- **WHEN** `pnpm check:full` runs and the directory exists
- **THEN** `test:ci` gets `CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1` and the
  path to the list

#### Scenario: A path to the list is set

- **WHEN** `pnpm check:full` or pre-push runs with `CODESCAN_PRIVATE_IDENTIFIERS`
- **THEN** the test step of the plan gets that path in the environment: `test:ci` in the
  full set, `test:repository` in a fast plan
