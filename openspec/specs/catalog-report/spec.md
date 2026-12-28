# catalog-report Specification

## Purpose

This spec describes the report catalog of a code-scanner run: the artifact files, their placement, the report boundary and the summary.

Neighboring capabilities in the same area: `catalog-report-viewer`, `catalog-report-viewer-labels`.

## Requirements

### Requirement: Contents of the report catalog

A run MUST write into the `--out` directory the files:

```text
the self-contained viewer `index.html` (opens over `file://` without a server), `findings.json`, `summary.json`, `remediation-plan.md`, `fix-request.md` (a portable prompt for a fixing agent — see spec fix-request), `findings.sarif` (SARIF 2.1.0 for handing results to CI; the `message` field carries only the masked excerpt) and `findings.db` (a SQLite snapshot with the tables `scans`, `files` and `findings`, readable without parsing JSON).
```

The SARIF tool driver information URI MUST identify the code-scanner repository
(`https://github.com/apolenkov/code-scanner`).

By default `--out` MUST point at a directory next to the target
(`<parent>/code-scanner-report-<ts>`). An explicit `--out` MUST resolve outside the canonical
scanned tree. If the path equals the target or lies inside it, scan MUST fail before creating the
report directory and any missing parent directories.

#### Scenario: a report directory inside the target is rejected before creation

- GIVEN `--out` points inside the scanned repository
- WHEN scan runs
- THEN scan fails, and neither the report directory nor the missing parents are created.

#### Scenario: the default path stays next to the target

- GIVEN `--out` is not given
- WHEN scan runs
- THEN the report directory is created next to the scanned tree.

### Requirement: Protect existing files in the output directory

Existing report artifact names MUST NOT be replaced unless the destination contains a valid
code-scanner findings document as its report marker. Refusal MUST precede local history writes,
chmod and artifact writes, with a reason and a new-directory suggestion. Empty directories and
directories without conflicting artifacts remain usable; a prior valid report may be replaced.

#### Scenario: Foreign report-name collisions

- GIVEN the destination contains an existing index.html or summary.json without the scanner report marker
- WHEN scan uses it as `--out`
- THEN the command fails, all original bytes and the directory mode remain unchanged, and no report artifacts are added.

#### Scenario: Reusing a scanner report

- GIVEN a previously generated code-scanner report with its valid findings document
- WHEN scan writes a new report to the same directory
- THEN the report is replaced normally, and unrelated files are left alone.

### Requirement: Symbolic-link checks of the report directory

Existing parent symbolic links MUST be considered by the boundary check; an unresolvable
or cyclic symbolic link MUST cause a refusal before the directory is created. After creating the
directory scan MUST re-check its actual canonical path and fail before discovery and report
writing if the path turned out to be inside the target.

#### Scenario: a parent symbolic link does not bypass the boundary

- GIVEN an existing parent symbolic link in `--out` resolves inside the scanned repository
- WHEN scan runs
- THEN scan fails before creating the target report directory.

#### Scenario: a changed path is not used for report writing

- GIVEN an existing ancestor of `--out` resolves inside the target after the preliminary check
- WHEN scan re-checks the created directory
- THEN scan fails before discovery and writing the report files.

### Requirement: Artifact URI normalization in SARIF

The artifact URI in `findings.sarif` MUST normalize platform path separators and MUST
drop `.`/`..` segments before percent-encoding. On POSIX a backslash MUST be
kept as a file-name character, encoded as `%5C`, not as a separator. A finding region MUST
be published only for a plausible 1-based range (`startLine >= 1`, `endLine >=
startLine`); for an implausible or missing span the `region` field MUST be absent rather than
carry invented numbers.

#### Scenario: a path with a back separator and traversal does not enter SARIF

- GIVEN a finding in a file whose path contains a platform separator or a `..` segment
- WHEN `findings.sarif` is written
- THEN the artifact URI is normalized: segments are joined with `/`, there are no
  `.`/`..` segments, and the region is published only for a plausible range.

#### Scenario: a backslash keeps the POSIX name

- GIVEN on POSIX a finding in the tracked file src/a\b.ts
- WHEN findings.sarif is written
- THEN the URI src/a%5Cb.ts resolves to the same file as the original path.

### Requirement: New data in portable exports

The run's `findings.db` MUST carry the history schema v12 with `pi` selection decisions (for new
reports — only `full-mode`) and finding data; the assessment table `laya_assessments` is empty in
new scans' reports; when re-exporting an old scan, its history's assessment rows are carried into
`findings.db` as data of previous versions, and the `layaAssessments` field is not written to
`findings.json`.

#### Scenario: re-exporting an old scan keeps its old assessments in the database only

- GIVEN the history has a scan with assessments of previous versions
- WHEN its report is re-exported from the dashboard
- THEN the export's `findings.db` has schema v12 and carries `laya_assessments` rows, while
  `findings.json` has no `layaAssessments` field.

### Requirement: New SARIF fields and reason codes

`findings.sarif` MUST include the new data in properties: the finding kind (including
`personal-data`/`corporate-sensitive`) and safe reason codes — the `message` field still
carries only the masked excerpt. Exports MUST NOT contain raw prompts, file text or free text of
model answers.

#### Scenario: sarif and db carry the new fields

- GIVEN a `pi` run
- WHEN `findings.db` and `findings.sarif` are read
- THEN `findings.db` contains schema v12 and the findings, and `findings.sarif`
  carries the kind and reason codes in properties with a masked `message`.

### Requirement: Safe JSON embedding in index.html

The JSON embedded in `index.html` MUST escape every `<` as `<`,
plus U+2028 and U+2029, so a path or excerpt like `<!--<script>` does not
break page parsing; the JSON meaning does not change.

#### Scenario: a path with `<!--<script>`

- GIVEN a tracked file `a<!--<script>b.cfg` with a finding
- WHEN `index.html` is built
- THEN there is no `<` character inside the script, and the data reads back with the original path.

### Requirement: Machine format `findings.json` version 2

`findings.json` MUST be stably serializable (deterministic field order and sorting), readable by
the viewer and by external tools; the schema version is required (`schemaVersion`). New
runs MUST write `schemaVersion: 2` — including the `personal-data`/`corporate-sensitive` kinds, the
`piReviews` field and `pi` coverage by selection states. Reading `schemaVersion: 1` documents was
removed by decision ADR 0001; only version 2 is supported.

#### Scenario: determinism

- GIVEN two runs over the same mocked inputs
- WHEN findings.json is compared
- THEN the files are byte-identical.

#### Scenario: non-ASCII keys do not depend on collation

- GIVEN an object with the keys `a`, `z`, `ä`
- WHEN stable serialization runs
- THEN the order is `a`, `z`, `ä` (code-unit), regardless of the host locale.

### Requirement: Serializing undefined and functions to JSON

Serializing the bare value `undefined`, a function or a symbol (not an object property) MUST
write `null` rather than the literal `undefined`: otherwise the document stops parsing as JSON.

#### Scenario: undefined, a function and a symbol are written as null

- WHEN `stableStringify` receives the bare value `undefined`, a function or a symbol
- THEN the result is `null` with a trailing newline; an object property with `undefined` does not
  enter the document.

### Requirement: Contents of the summary `summary.json`

The file MUST contain the target and run time, file counts by status, finding kinds and severity
levels, coverage and errors per stream, `pi` token usage, detector versions, the configuration
hash, duration, the `reveal` flag, the actual excerpt mode `excerptMode` and the completion reason.
`excerptMode` MUST be `masked`, `revealed` or `not-stored`; `reveal` describes the run setting and
MUST be kept as a fact even if excerpts were not stored in the portable report.

#### Scenario: portable report of a revealing run

- GIVEN a run with `--reveal` exported from the central history
- WHEN the portable report replaces unsaved excerpts with `…`
- THEN `summary.json` keeps `reveal: true`, reports
  `excerptMode: "not-stored"`, and the viewer hides the placeholders and explains
  that the excerpts were not written.

### Requirement: Pi summary: mode and path counters

For the `pi` stream the summary MUST contain `piMode` (always `full`; kept for v2 readers) and
path counters: eligible, selected, checked, not-selected, error, technical skips — plus the number
of separate `pi` calls across SHA groups. The `not-selected` counter MUST equal the number of paths in
the `not-selected` state; the current version never assigns it, so in new runs it is zero.
`timings` holds `totalWallMs` and `piCallMs`; there is no `layaCallMs` key.

#### Scenario: summary of a pi run

- GIVEN a run: 26 eligible paths, 25 `pi` calls across SHA groups (one
  pair of identical files), one path got a technical skip
- WHEN `summary.json` is read
- THEN `piMode:"full"`, eligible=26, selected=26, checked=25, not-selected=0,
  error=0, technical-skipped=1 and the call count 25 are consistent with
  `findings.json`; there is no `layaCallMs` key.

### Requirement: Reconciling pi counters when writing the report

Before writing the report the CLI `scan` MUST reconcile the `pi` coverage counters with path states
in `findings.json`. `eligible` MUST equal the number of paths with a `pi` state without reason
`file-excluded`; `selected`, `checked`, `error` and technical skips MUST be counted only among
those paths; the call count MUST equal `usage.piCalls` and not exceed `selected`. A path with
reason `file-excluded` MUST have state `technical-skip` and no selection reason.

#### Scenario: summary completeness

- GIVEN a run over the test file set
- WHEN `summary.json` is read
- THEN all listed fields are present and consistent with `findings.json`.

#### Scenario: a run with excluded files writes the report

- GIVEN CLI `scan` with the `pi` stream over a repository of a text file,
  a binary file and a symbolic link
- WHEN the report is written
- THEN the run finishes with status `completed`, `summary.json` contains
  eligible=1, selected=1, checked=1, not-selected=0, technical-skipped=0,
  and both excluded files in `findings.json` carry `technical-skip` with
  reason `file-excluded`.

### Requirement: Coverage counter mismatch error

A mismatch MUST end report writing with the error `scan: Pi report metadata is inconsistent`, and
the run history gets status `failed`; a path excluded at the read stage MUST NOT by itself cause
this error. Exporting a report from history MUST apply the same reconciliation rule (spec
dashboard-history-coverage).

#### Scenario: a counter mismatch stops writing

- GIVEN a run result with `pi` on, where `checked` in the summary is not
  equal to the number of `checked` paths in `findings.json`
- WHEN CLI `scan` writes the report
- THEN writing fails with
  `scan: Pi report metadata is inconsistent`, and the run history gets status
  `failed`.

### Requirement: Invalid threshold of an old report

The catalog MUST stay functional when reading an old `triage` report without a valid threshold.
Only a finite number in the range 0–1 MUST be shown with two decimal places; other values MUST be
shown as `Triage threshold: unknown`.

#### Scenario: regression check

- GIVEN an old report with a missing, string or invalid numeric threshold
- WHEN the catalog summary is displayed
- THEN the counters and an unknown threshold are visible, rendering does not fail.

### Requirement: Coverage lines only for chosen engines

The viewer and dashboard catalog summary MUST show a coverage line only for an engine the run
chose or has coverage for. An engine that was neither chosen nor has coverage MUST NOT have a line: the
words "not selected" do not appear in the coverage list. An engine chosen by a run without
recorded coverage MUST be shown with the words "no coverage recorded". If no engine was chosen and
there is no coverage, the list MUST NOT be rendered.

#### Scenario: the local report shows only OSS

- GIVEN a report of the `oss` stream run with coverage "26 checked"
- WHEN the catalog summary is open
- THEN the "Coverage by engine" list has one OSS line and no `Anonymization gateway` or `Pi` lines.

#### Scenario: a chosen engine without coverage stays visible

- GIVEN the run chose `oss` and `agw`, and only `oss` has coverage
- WHEN the catalog summary is open
- THEN `agw` shows "no coverage recorded" and there is no `Pi` line.
