# repository-docs-checks Specification

## Purpose

This spec describes the checks over documentation and public texts: the English documentation layer, browser presence before diagram rendering, the ban on internal codes and links to closed plans in public texts, and the lychee check of Markdown links and anchors.

## Requirements

### Requirement: Browser presence check before rendering

The `pnpm docs:diagrams` command MUST, before rendering, check that the browser path puppeteer
will pick is a file (a directory does not count). If the file is missing, the command MUST exit
with code 1 and print the path it looked for, the variable name `PUPPETEER_EXECUTABLE_PATH` and the
browser install command (`pnpm exec puppeteer browsers install chrome-headless-shell`) when this
variable is unset.

#### Scenario: no browser

- **WHEN** puppeteer points at a browser file that does not exist
- **THEN** the command ends with code 1 and prints that path, the install command and `PUPPETEER_EXECUTABLE_PATH`, and mermaid-cli is not started

#### Scenario: the browser exists

- **WHEN** the browser file exists
- **THEN** mermaid-cli renders `docs/architecture/architecture.md` and the command ends with code 0

### Requirement: PUPPETEER_EXECUTABLE_PATH does not point at a file

When `PUPPETEER_EXECUTABLE_PATH` is set and does not point at a file, the message MUST name the
variable as the reason and suggest fixing the path or unsetting the variable; it MAY name the install
command only as an action to take after the variable is unset.

#### Scenario: the variable does not point at a file

- **WHEN** `PUPPETEER_EXECUTABLE_PATH` is set and points at a directory or a missing path
- **THEN** the command and the `--check` flag end with code 1, the message names this variable as the reason and suggests fixing the path or unsetting the variable; the install command is named only as an action after that

### Requirement: The --check run without rendering and in pre-push

The `--check` flag MUST run only this check without rendering. Pre-push MUST call the check with
the `--check` flag before the long checks: in the fast path on document edits and in the push
set.

#### Scenario: check only

- **WHEN** the command runs with the `--check` flag and the browser exists
- **THEN** it ends with code 0 and draws nothing

### Requirement: Diagram rendering errors and the temporary directory

If rendering fails, the command MUST print the mermaid-cli error text without browser stack
frames, with a `docs:diagrams:` prefix on the first line, and exit with code 1. The directory with
the rendering result MUST be deleted after the run. Consumer of the requirement: a project
contributor who runs pre-push on a fresh machine.

#### Scenario: an error in a diagram

- **WHEN** `docs/architecture/architecture.md` contains a diagram with a syntax error
- **THEN** the command prints the error text without stack frames, the first line starts with `docs:diagrams:`, exit code 1

#### Scenario: the temporary directory

- **WHEN** rendering finished with success or failure
- **THEN** the result directory is deleted

### Requirement: Public texts without internal codes or links to closed plans

The test `tools/repository/internal-ids.test.ts` MUST fail with a path and a line number when a
tracked code file (`.ts`, `.tsx`, `.mjs`) or a user-facing document (`README*.md`, `ONBOARDING.md`,
`CONTRIBUTING.md`, `SECURITY.md`, `docs/*.md`, `docs/en/*.md`, `readme.md` in `apps/*` and
`packages/*`) contains a case-insensitive plan reference (`plan C6`, `plan §P6`, `audit plan`), a stage
code as a standalone word (C2 to C19, P1 to P9, T10 to T19) or the word MR.

#### Scenario: a plan reference in a comment

- **WHEN** a comment in a `.ts` file contains `plan C6`
- **THEN** the test reports the path, the line and the matched word and fails

#### Scenario: a stage code in a document

- **WHEN** `docs/architecture/architecture.md` contains the word C8
- **THEN** the test fails

### Requirement: Exceptions and control characters in public texts

The test `tools/repository/internal-ids.test.ts` MUST skip decision records and data: `docs/adr`,
`docs/evidence`, `openspec/`, `*.fixture.ts` files and the test itself. The codes C0 and C1 (control
characters) MUST NOT count as a violation. Consumer of the requirement: a project contributor
opening a PR.

#### Scenario: a decision record

- **WHEN** an ADR in `docs/adr` contains the word C8
- **THEN** the test reports no violation

#### Scenario: control characters

- **WHEN** a comment describes the control characters C0 and C1
- **THEN** the test reports no violation

### Requirement: lychee checks Markdown links and anchors

The check of cross-file links and heading anchors in Markdown MUST run via `pnpm docs:links`
(lychee with `include_fragments = "full"`, offline) in CI and in pre-push. The repository MUST NOT
keep its own Markdown link parser that only checks that a link's target or anchor exists. Checks
that need more than target existence (for example README image alt text and weight) stay. Consumer
of the requirement: a project contributor editing documents.

#### Scenario: a link to a missing file

- **WHEN** a document links to a file that does not exist
- **THEN** `pnpm docs:links` fails and names the file and the line

#### Scenario: a link to a missing anchor

- **WHEN** a document links to a heading that is not in an existing file
- **THEN** `pnpm docs:links` fails and names the anchor

### Requirement: English documentation layer

Project documentation is English prose: `README.md` is the English front door, `README.ru.md` is
its Russian copy, and every Russian document lives as a `*.ru.md` copy next to its English
original. The directory `docs/en/` MUST contain the English documents `README.md` (an index),
`usage.md`, `architecture.md`, `security.md` and `decisions.md`, each linking the main document it
condenses.

#### Scenario: a reader without Russian

- WHEN a reader opens `docs/en/README.md`
- THEN they see the list of English documents and, for each, the path of its main source.

### Requirement: Language of project documents

`pnpm lang:check` MUST fail on Cyrillic in production code outside the whitelisted detection-domain
data files and fixtures, on any Cyrillic outside code blocks and inline code in docs (`*.md` in
`docs/`, `openspec/`, `.github/`, the root and the `apps/`/`packages/` readmes) except `*.ru.md`
copies, naming the file and the line with no thresholds, and on Cyrillic in `docs/en/**/*.md`
(including subdirectories) outside code blocks and inline code. `pnpm docs:stale` MUST scan
`docs/en/`.

#### Scenario: Cyrillic in an English document

- GIVEN a Russian word appeared in `docs/en/usage.md` outside a code block
- WHEN `pnpm lang:check` runs
- THEN the check fails with the path and the line number.

#### Scenario: A Russian paragraph in a long English document

- GIVEN a long English document with one Russian paragraph outside code
- WHEN `pnpm lang:check` runs
- THEN the check fails naming the paragraph's file and line.

#### Scenario: A short Russian file

- GIVEN a two-line file of Russian prose in the doc scope
- WHEN `pnpm lang:check` runs
- THEN the check fails with the path and the line number.

### Requirement: Completeness of the English layer

The check `tools/docs/docs-en.ts` in `pnpm repo:lint` MUST fail when `docs/en/decisions.md` does
not name a file from `docs/adr/` or `docs/en/usage.md` does not name a flag of the CLI help text.

#### Scenario: a new decision with no line in the index

- GIVEN `docs/adr/` gained the file `9999-example.md` and `docs/en/decisions.md` does not name it
- WHEN `pnpm repo:lint` runs
- THEN the check `tools/docs/docs-en.ts` fails with the file name.

#### Scenario: a new flag with no description

- GIVEN the CLI help text gained the flag `--example` and `docs/en/usage.md` does not name it
- WHEN `pnpm repo:lint` runs
- THEN the check `tools/docs/docs-en.ts` fails with the flag name.
