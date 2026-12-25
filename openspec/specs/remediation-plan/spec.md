# remediation-plan Specification

## Purpose

This spec describes `remediation-plan.md` — template-based generation of a finding remediation plan that agrees with report masking.

## Requirements

### Requirement: Template generation of the remediation plan

`remediation-plan.md` MUST be built automatically from the findings.

```text
For each finding kind in the report a section is created with the fitting steps: `credential-secret` — revoke and replace the secret, move it to a secret store and check the Git history; `internal-domain` — replace the domain with a configuration parameter; `person-name` — delete the full name or replace it with a role; `confidentiality-marker` — review the marking and move the material if needed; `agw-entity` — review by hand the entity that has no main finding kind; `classifier-sensitive` — review by hand the range flagged by the model; `personal-data` — delete the personal data or replace it with a safe wording; `corporate-sensitive` — review the content for trade secrets and move the material if needed.
```

#### Scenario: the plan is built from the kinds in the report

- GIVEN the report has findings of several kinds
- WHEN the report files are written
- THEN `remediation-plan.md` contains one section per kind found, with its steps,
  without plaintext values even under `--reveal`.

### Requirement: Finding grouping and kind labels

Findings are grouped by file and sorted by severity level; each task gets a checkbox.
Kind labels MUST be updated together with the finding-kind list — in the report catalog, SARIF and
plan templates.

#### Scenario: the plan covers all findings

- GIVEN findings.json with findings of every kind
- WHEN plan generation
- THEN every finding is reflected by a checkbox in its kind's section; inside
  the section findings are sorted from `high` to `low`.

### Requirement: The plan agrees with masking

The plan MUST NOT contain the findings' original values regardless of `--reveal`
(the plan may travel with the repository). Links point to the path,
the line, the finding kind and its `id`. Unicode formatting control
characters (in particular bidi controls), and the U+2028/U+2029 line and
paragraph separators in finding text and paths, MUST be escaped
as `\uXXXX` sequences and MUST NOT appear in the plan literally: otherwise
the rendered plan reorders or hides its own text.

#### Scenario: --reveal does not break the plan's safety

- GIVEN a run with --reveal
- WHEN `remediation-plan.md` is generated
- THEN plaintext values are absent from the file, id links are present.

#### Scenario: path names do not change text direction

- GIVEN a file name contains bidi controls, including together with a backtick
- WHEN remediation-plan.md and fix-request.md are generated
- THEN the control characters are escaped as \uXXXX and do not appear literally.

#### Scenario: a Unicode paragraph separator does not stay a literal

- GIVEN a file name contains U+2029, including together with a backtick
- WHEN remediation-plan.md and fix-request.md are generated
- THEN U+2029 is escaped as \u2029; the name is restored from the JSON literal.
