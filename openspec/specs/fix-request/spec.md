# fix-request Specification

## Purpose

This spec describes `fix-request.md` — a portable prompt for a fixing agent: its structure and content, enough for an autonomous repair.

## Requirements

### Requirement: A portable prompt for a fixing agent

The report directory MUST contain `fix-request.md` — a self-contained task
for any configured model or agent that fixes findings in the repository. The file is written on
every scan together with the other report documents and is not tied to a particular agent, model
or execution tool.

#### Scenario: the file is present in the report directory

- GIVEN a finished scan run
- WHEN the report directory is written
- THEN it contains `fix-request.md` alongside `findings.json`,
  `summary.json`, `remediation-plan.md`, `findings.sarif`, `index.html`.

#### Scenario: zero findings

- GIVEN a run without findings
- WHEN `fix-request.md` is generated
- THEN the file explicitly states there is nothing to fix and contains no finding
  list.

### Requirement: Prompt contents

The prompt MUST include:

```text
the context (the repository underwent a DLP scan and the number of findings), the finding list with `path:line` locations, the finding kind, `id`, severity/confidence, the masked excerpt and the detector list; fix steps for each finding kind present; the agent's explicit duties — fix the listed findings, show the diff of the touched files, run the applicable checks (lint, typecheck, test) and re-check the handled files with a follow-up scan when code-scanner is available in the agent's environment.
```

The fix steps MUST come from the shared kind-to-steps table, shared with
`remediation-plan.md` (spec remediation-plan), including `personal-data` and `corporate-sensitive` —
the prompt MUST NOT emit a finding kind without steps.

#### Scenario: all findings are represented

- GIVEN findings.json with findings of several kinds and files
- WHEN `fix-request.md` is generated
- THEN each finding is represented by a `path:line` link (or `path` for
  file-level findings), a kind and an `id`; a finding with several paths lists
  all paths of the group.

#### Scenario: steps for the new kinds come from the shared table

- GIVEN findings.json with `personal-data` and `corporate-sensitive` findings
- WHEN `fix-request.md` is generated
- THEN the prompt contains steps for both kinds from the same mapping table
  used in `remediation-plan.md`.

#### Scenario: the expected result is explicit

- GIVEN `fix-request.md`
- THEN the text requires from the agent: the list of fixed `id`s, a diff, the check
  output and the list of unresolved findings with reasons.

### Requirement: The prompt agrees with masking

`fix-request.md` MUST NOT contain the findings' original values regardless
of `--reveal` (the file may travel outside the report). Excerpts are
masked by the same rule as in `remediation-plan.md`; the prompt
instructs the agent to find the actual value by `path:line` in the
working tree and MUST forbid printing and logging finding values
outside the mandatory `git diff`, where removed lines legitimately show
the previous value.

#### Scenario: --reveal does not break the prompt's safety

- GIVEN a run with `--reveal`
- WHEN `fix-request.md` is generated
- THEN plaintext values are absent from the file, `path:line` links and `id`s
  are present.

### Requirement: Robustness to repository content

File paths, the scan target and excerpts MUST be escaped when inserted into
`fix-request.md`: control characters and markdown special characters from arbitrary repository
content (for example, a file name with a newline or a backtick) MUST NOT break the prompt's
structure or create instruction injections — such values are serialized as literals.

#### Scenario: a hostile file name

- GIVEN a tracked file with `\n` or `` ` `` in its name
- WHEN `fix-request.md` is generated
- THEN the name is rendered as an escaped literal, and the section and checkbox
  markup is intact.
