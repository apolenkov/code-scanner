# dashboard-history Specification

## Purpose

This spec covers the central SQLite history of runs and the local UI over it: launching,
the token sign-in mode, run lists, and details.

Sibling capabilities in the same area: `dashboard-history-resume`, `dashboard-history-streams`,
`dashboard-history-gates`, `dashboard-history-progress`, `dashboard-history-progress-client`,
`dashboard-history-catalog`, `dashboard-history-accessibility`, `dashboard-history-context`,
`dashboard-history-inspector`, `dashboard-history-coverage`, `dashboard-history-preflight`,
`dashboard-history-queue`, `dashboard-history-projects`.

## Requirements

### Requirement: One UI over the central history

`code-scanner ui` MUST run a dashboard reachable only from the local computer (loopback).
Through it the user can start a scan on a given path, browse the history of runs, and open
the finding catalog of a chosen scan. `index.html` stays a standalone report; the dashboard is
a separate single-page app that reuses the catalog's components.

#### Scenario: The dashboard listens on a local address only

- GIVEN no `CODESCAN_UI_TOKEN` and no `--no-auth`
- WHEN `code-scanner ui --port <port>` runs
- THEN it listens on `127.0.0.1` only, stdout prints the address with a `token`; without a token, 403.

### Requirement: Scan details recover from a fetch failure

If loading or refreshing a scan detail fails, the view MUST show the error and offer a retry of
that detail request without repeating the action that triggered the refresh. During an active job,
the last snapshot MUST stay visible and automatic polling MUST continue alongside manual retry.

#### Scenario: A detail refresh fails after Stop

- GIVEN Stop succeeds, but the next detail request fails
- WHEN the operator selects Retry loading scan and the detail request succeeds
- THEN the scan detail updates without sending Stop again.

### Requirement: The history database

History MUST live in the central database `~/.code-scanner/history.db` (`node:sqlite`, the schema
version in `user_version`): tables `scans`, `findings`, `files`. History MUST NOT hold plaintext —
masked excerpts only; a run under `--reveal` MUST NOT be written to history, or must be marked and
keep only metadata without excerpts. A finding's raw value MUST NOT appear in the findings DTO,
the catalog table, reports, the database, SSE, or exports.

#### Scenario: History survives a restart

- GIVEN two runs of different repositories, the dashboard restarted
- WHEN the scan list opens
- THEN both scans show with repository, time, status, and counters.

#### Scenario: The raw value is unreachable outside the context endpoint

- GIVEN a finished scan with findings
- WHEN the list, details, files, findings, drift, progress, SSE,
  the export, and the database rows are read
- THEN no answer carries lines of the scanned file — only masked
  excerpts; only `GET /api/scans/:id/context` serves lines.

### Requirement: Line context

A finding's raw value is served only by the line-context endpoint (see the requirement "Line
context on an explicit request"): it serves a window of file lines from the scan commit's blob
and stores nothing. Finding masking stays in the single place, `normalizeAll`, which this does not
touch. The dashboard catalog MUST show sources and the masked excerpt in the same findings
table as the standalone report; finding details open in the file inspector.

#### Scenario: Finding details live in the inspector

- GIVEN a scan's finding catalog is open
- WHEN the user presses "Open in inspector"
- THEN the table is the one from `index.html`, and the details sit in the file inspector.

### Requirement: The engines and ruleId fields

JSON reports and the cache keep the optional `engines` and `ruleId` fields; old records read
without heuristic attribution. For OSS only the safe identifiers `gitleaks` and `fio` are kept;
for rules only `corp-internal-domain` and `corp-confidentiality-marker`. On read, the single
element of `rule_ids_json` yields `ruleId`; several different identifiers MUST yield an absent
field — a conflict MUST NOT be resolved by picking one value.

#### Scenario: Two different rules on a finding give no ruleId field

- GIVEN a finding in history carries two different rule identifiers
- WHEN the finding is read from history
- THEN it has no `ruleId` field; with one identifier the field equals it.

### Requirement: Where a finding comes from

Rewriting a finding with the same stable id and content version MUST merge known engines and
rule ids; a missing origin MUST NOT erase an already known one. Severity and confidence MUST keep
the highest known level, and the line range MUST cover both recorded ranges in either write order;
a missing range MUST NOT erase a known range. A completed path-only recheck MUST supersede earlier
findings of that stream for the same path only; incomplete checks and other paths MUST retain theirs.

#### Scenario: A rewrite merges origins

- GIVEN a finding is already recorded with a known engine
- WHEN a finding with the same id and content version is recorded with a different engine or
  none
- THEN it keeps every known engine and rule; an empty value does not wipe them.

### Requirement: Token sign-in

The token mode MUST be on by default: without `CODESCAN_UI_TOKEN` the server generates a token per
run and prints a URL like `/?token=<generated>`; the `--no-auth` flag MUST turn the check off
explicitly. With a token set, the server MUST check the token before serving the dashboard or the
API. A successful `GET /?token=...` MUST set a temporary `HttpOnly; SameSite=Strict` cookie and
redirect to a URL without the token.

#### Scenario: The browser opens the protected dashboard

- GIVEN the server runs with a token
- WHEN the browser opens `/?token=<valid>`
- THEN the server redirects to a URL without the token, and later requests for
  resources, the API, and events pass with the issued cookie.

### Requirement: The session cookie

The cookie MUST let the browser reach resources, the API, and progress events; it MUST stop
working after a server restart. A wrong explicitly passed token MUST be rejected even with a
valid cookie present. A token from the environment MUST NOT be printed in output.

#### Scenario: The cookie works only on the server that issued it

- GIVEN the browser received a session cookie
- WHEN the server is restarted afterwards, or the request passes a wrong token explicitly
- THEN the request is rejected.

### Requirement: Compatibility with old Judge records

The history database MUST remain able to read the older `scans.request_json.judge` field and the
`judgments` table. For a historical scan, a stored judgment MUST apply only to its original
finding, when both `input_hash` and `judge_fp` match; on a mismatch it is ignored.
This compatibility exists only to read old results. New scans, resumes, and follow-up runs MUST
NOT start Judge, reach out to TypeSafe, or write new rows to `judgments`.

#### Scenario: An old judgment applies only to its original finding

- GIVEN an old record holds a judgment for a finding with `input_hash` and `judge_fp`
- WHEN the dashboard or an export reads that record
- THEN the judgment applies only when both fingerprints match; otherwise
  it is ignored.

#### Scenario: A new scan creates no Judge record

- GIVEN a new scan starts or an old one resumes
- WHEN processing completes
- THEN Judge never ran and no new row appeared in `judgments`.

### Requirement: Parsing the JSON

Stored history JSON MUST be parsed by one piece of code per field. `scans.summary_json` MUST
read through `decodeScanSummary`: a part with a wrong shape (`usage`, `timings`, `pi.piCoverage`,
`pi.piProvenance`) MUST count as absent, never coerced. Legacy parts of old runs
(`pi.layaAssessments`, `timings.layaCallMs`, `piCoverage` with a `triage` mode and a threshold)
MUST read without error; the first two stay out of the exported summary, `piCoverage` exports
as is.

#### Scenario: A broken summary part is absent

- GIVEN `summary_json` holds a malformed `pi.piCoverage` or `pi.piProvenance`
- WHEN `decodeScanSummary` runs
- THEN the result has no such part, and the rest reads.

### Requirement: Exporting the report

A report export MUST end with error `export-metadata-invalid` when the part it needs is absent,
and `piProvenance` MUST carry exactly the known keys and safe values. `scans.request_json` MUST
be validated when the row is read: an invalid required field (`streams`, `detectors`,
`maxFileBytes`, `inputHashes`) or an invalid optional field MUST raise the error `history:
scans.request_json holds invalid <field>`.

#### Scenario: piProvenance with an extra key

- **WHEN** `summary_json` holds `pi.piProvenance` with a key outside
  the known set
- **THEN** the report export ends with `export-metadata-invalid`

#### Scenario: An incomplete request_json

- **WHEN** `request_json` equals `{"v":1}`
- **THEN** reading the scan throws `history: scans.request_json holds invalid streams`

### Requirement: SSE events

The SSE events `progress` and `done` in the dashboard MUST pass a structural check; a malformed
event MUST close the stream and call `onError`, never reaching the views. The HTTP contract
declarations on the server and in the dashboard MUST be tied by an automatic type check that
fails `pnpm typecheck` when a field is renamed, added, or retyped on one side only.

#### Scenario: A malformed progress event

- **WHEN** the server sends `progress` with `done: "x"`
- **THEN** `onError` is called and `onProgress` is not

### Requirement: Schema v12 and reading legacy data

History MUST create v12 from one set of definitions and open only empty new databases or
databases with `user_version` 12. Any other version MUST be
refused with `history: schema vN is unsupported; no changes made`, leaving bytes, permissions, and
schema untouched. History MUST preserve all existing rows without a reset or a version change.
A nonempty database without a version mark, symbolic links, and other dangerous path objects
are refused without changing data.

#### Scenario: A v12 scanner reads and rewrites a scan with OSS tool results

- **GIVEN** a v12 database with or without the optional `files.oss_states_json` column
- **WHEN** the current scanner opens it and writes a scan with separate OSS tool results
- **THEN** the column and its invalidation trigger are present
- **WHEN** an earlier v12 scanner reads the file rows
- **THEN** the stream map contains only detector ids and the scanner can open the scan and write another scan.
- **WHEN** the earlier scanner updates a file result, even for the same content
- **THEN** the newer scanner discards obsolete tool evidence for that row.

#### Scenario: Retry after adding a tool to an older scan

- GIVEN a clean file with a checked OSS stream and no individual tool marks
- WHEN an added tool stops or fails and its retry succeeds
- THEN history MUST retain the previous tool's check for the same content only if
  its resume key matches the latest applicable run and any recorded path set
- AND an absent key or a later error MUST NOT count as a successful check.

#### Scenario: A database of another version is refused untouched

- GIVEN a history file whose `user_version` differs from 12 (lower or higher)
- WHEN history opens
- THEN the open fails with the error
  `history: schema vN is unsupported; no changes made` carrying the found version
  in place of N; the file's bytes, permissions, and schema are unchanged.

#### Scenario: A new database starts at v12

- GIVEN no history file exists
- WHEN history opens
- THEN a database is created with `user_version` 12 and the full schema, including
  `scans.progress_json`, `scans.stream_state_json`, `queued_scans`, and
  `laya_assessments`.

#### Scenario: A failed creation leaves no half schema

- GIVEN no history file exists
- WHEN one schema definition fails to execute
- THEN the open fails, and the file holds no tables and no version mark; reopening
  creates the database from scratch.

### Requirement: The SQLite database

The check for dangerous path objects MUST precede opening SQLite; the usual pinning of permissions
for a fresh or supported database stays. The new database's schema MUST be created in one
transaction. First opens MUST inspect one read-only schema snapshot and wait for transient WAL contention within
the busy timeout. The `laya_assessments` table remains in the schema: new runs neither write it nor
read it, and its rows in existing databases MUST NOT be deleted.

#### Scenario: A symbolic link where the database sits is refused before opening

- GIVEN the database directory, the database file, or a `-wal`/`-shm` sidecar is a symbolic link
- WHEN history opens
- THEN the open fails and the link's target is unchanged.

### Requirement: Schema v12

The schema MUST store: the `pi` decision per path (state, reason); `piReviews` on findings (absent
for new runs); on every finding the exact stream `stream_key` and a supersede flag `superseded`;
the live-progress snapshot `progress_json`. New records MUST use only current values: the `pi`
reason and selection reason are `full-mode` (plus technical-skip and error reasons); the `laya`
stream and the `classifier-sensitive` kind are not written.

#### Scenario: A new run writes only current values

- GIVEN a fresh v12 database and a finished `pi` scan
- WHEN history is read after the write
- THEN paths carry the reason `full-mode` or a technical-skip or error
  reason, and there are no `classifier-sensitive` findings and no `laya_assessments` rows.

### Requirement: The stream_state_json column

The column `scans.stream_state_json TEXT` (nullable) MUST store `{"skipped": [<stream>]}` — stream
keys only, no paths or excerpts; an empty list is stored as NULL. Queue parameters
(`queued_scans`) MUST be written only to the private history, with the allowed set of fields.
The portable `findings.db` MUST keep a compatible empty queued_scans schema without its rows.

#### Scenario: A portable export holds no queue

- GIVEN a private database with jobs in `queued_scans`
- WHEN history exports to a portable `findings.db`
- THEN its `queued_scans` table is empty and no runtime tickets are there.

### Requirement: Old records

Readers MUST accept, in a v12 database, data from earlier versions without error: the finding kind
`classifier-sensitive`, the detector id `laya` in findings and stream lists, the
`pi_reason` and `pi_selection_reason` values `agw-oss-finding`, `laya-threshold`,
`first-phase-uncertain`, `pi-not-selected`, `piReviews` rows, `summary_json` parts with a `triage`
mode, `layaAssessments`, and `timings.layaCallMs`. Earlier findings and reports of old runs stay
available to view and export.

#### Scenario: A database with Laya and triage data opens and reads

- GIVEN a v12 history database holding data from earlier versions:
  `classifier-sensitive` findings of the `laya` stream, files with reasons
  `laya-threshold` and `pi-not-selected`, `laya_assessments` rows,
  `piReviews`, and `summary_json` with a `triage` mode
- WHEN the current version opens history and reads the scan list,
  a scan, files, and findings
- THEN the read finishes without errors, values match what was written, and
  the `laya_assessments` rows are intact.

### Requirement: Raw texts

New tables and fields MUST NOT store file text, raw prompts, or free text from model answers.
The report's portable `findings.db` MUST carry the same schema v12.

#### Scenario: The report's portable database carries the same v12 schema

- WHEN a report is exported from the dashboard
- THEN the export holds a `findings.db` with history schema v12.

### Requirement: Expected HTTP report export failures

The report export HTTP endpoint MUST return the expected error code instead of an internal
error: `export-destination-exists` (409), `export-metadata-invalid` (422), or `scan-not-found`
(404). Unexpected errors retain the generic internal-error response.

#### Scenario: An occupied destination or incomplete scan metadata

- WHEN the report export returns an expected typed error
- THEN the HTTP response preserves its code and corresponding status.
