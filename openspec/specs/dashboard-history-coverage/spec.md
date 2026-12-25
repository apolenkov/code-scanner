# dashboard-history-coverage Specification

## Purpose

This spec covers coverage and the set of checked files: pi coverage, drift, the
exact intersection, and the portable export. Split out of `dashboard-history`;
the shared rules for this area live there.

## Requirements

### Requirement: The pi state of excluded paths in history and export

For a path excluded at the read stage in a run with `pi` enabled, the history row MUST keep the
same `pi` state as that run's `findings.json`: `technical-skip` with reason
`file-excluded`. The rule MUST also hold for files cut off before the detectors, whose rows
are written before grouping and when the scan stops.

#### Scenario: The cut-off file row matches the report

- GIVEN a CLI `scan` with the `pi` stream and a symbolic link in the repository
- WHEN the run is written to history
- THEN the link's history row keeps `technical-skip` with reason
  `file-excluded`, just like `findings.json`.

### Requirement: pi coverage survives a follow-up run without pi

A run without `pi`, including a dashboard follow-up run of another stream, MUST NOT change a
row's stored `pi` state; a row first written by a run without `pi` stores no `pi` state.
Exporting a report from history MUST verify the `pi` coverage counters against the per-path
states using the CLI `scan` report-write rule (the catalog-report spec): paths with reason
`file-excluded` are not in `eligible` and in no counter.

#### Scenario: A dashboard run with excluded files exports

- GIVEN a finished dashboard run with the `pi` stream over a repository of
  a text file, a binary file, and a symbolic link
- WHEN the user exports the report
- THEN the export succeeds; the history rows of both excluded
  files keep `technical-skip` with reason `file-excluded`, and the
  `summary.json` counters agree with `findings.json`.

#### Scenario: A follow-up run of a stream without pi keeps excluded-file state

- GIVEN a run with the `pi` stream where the history row of a symbolic link keeps
  `technical-skip` with reason `file-excluded`
- WHEN the dashboard starts a follow-up run of a stream without `pi` that rewrites
  the read-stage verdicts
- THEN the link's row still keeps `technical-skip` with reason
  `file-excluded`, and the report export passes.

### Requirement: An export error when coverage disagrees

A mismatch, or a row of a run with `pi` missing a `pi` state or `pi` reason, MUST end the export
with error `export-metadata-invalid`. History rows written before this rule MUST NOT be
rewritten. Consumers: the dashboard's report export and the central history.

#### Scenario: An old record without pi state does not export

- GIVEN a run with the `pi` stream written before this rule: the row of a
  symbolic link stores no `pi` state
- WHEN the user exports the report
- THEN the export ends with `export-metadata-invalid` and history rows do
  not change.

### Requirement: Drift for a target inside the repository

The drift check SHALL compare changed and deleted paths relative to the chosen scan directory, including a target inside a repository. Porcelain paths relative to the Git root SHALL be relativized by stripping the target prefix; paths outside the target SHALL NOT enter the result.

#### Scenario: A change in a nested target

- **WHEN** one tracked file in the scanned subdirectory is modified and another deleted, with HEAD unchanged
- **THEN** drift reports both paths relative to the subdirectory, ignoring changes outside the target

### Requirement: Verified metadata in the portable summary

The portable history export MUST keep `usage.piAttempts`, verified by the decoder,
in `summary.json` and `findings.db`. The attempt count MUST stay separate from `usage.piCalls`.
Arbitrary fields of the source summary MUST NOT be copied.
The exported copy's `scans.request_json` MUST contain only known request-snapshot fields; an unreadable snapshot MUST export as NULL. The source history record MUST NOT change.

#### Scenario: Repeated model calls

- GIVEN a scan with `usage.piCalls=1` and `usage.piAttempts=3`
- WHEN history is exported
- THEN both summaries keep `piCalls=1` and `piAttempts=3`.

#### Scenario: An unknown request-snapshot field

- GIVEN a history record whose `request_json` carries a field outside the known request-snapshot set
- WHEN history is exported to a portable report
- THEN `findings.db` has no such field and the source record is unchanged.

#### Scenario: An unreadable request snapshot

- GIVEN a history record whose `request_json` does not read as a request snapshot
- WHEN the scan rows are copied into the portable `findings.db`
- THEN `request_json` in the copy is NULL and the source record is unchanged.

### Requirement: The exact intersection of checked files

The checkedByAll field in detail and progress MUST hold the number of unique paths for which every
participating stream has a checked state. The participating streams MUST include the record's
streams, the full-coverage keys, and the current perStream keys. A missing state, an error, and a
skip MUST exclude the path; a closed stream MUST stay a participant. OSS MUST count as one
aggregated history stream, including the chosen tools. With no streams at all, the result MUST
be zero.

#### Scenario: Different checked sets

- GIVEN AGW checked only a.ts and OSS only b.ts
- WHEN the server serves detail and progress
- THEN checkedByAll is zero while each stream has checked equal to one.

#### Scenario: Another run's gate changes without growing the intersection

- GIVEN an external scan's silent recheck fixes one stream's error while another stream is still missing
- WHEN the first stream's gate turned ok but checkedByAll and progress_json did not change
- THEN the snapshot comparison accounts for the gates and SSE delivers their new state
- AND the gates and the exact intersection are computed from one full registry snapshot without paths or excerpts.

### Requirement: One coverage snapshot for details and progress

The server MUST use one full consolidated snapshot for checkedByAll and gates in every
detail and progress event, including activeJob and the subscribed SSE. Pagination and the catalog
limit MUST NOT bound this counter. The counter MUST be a non-negative safe integer and MUST
NOT contain paths or file fragments. The panel MUST show the exact checkedByAll without
deriving it from the minimum of counters or a partial page.

#### Scenario: The intersection changed after a rerun

- GIVEN a path had one stream's error and the SSE subscription is already open
- WHEN history receives checked for that stream
- THEN the next progress and the panel's meter show the new exact counter.

#### Scenario: Full snapshot against an old server

- GIVEN the full snapshot holds more than 20,000 paths or the server sent no new field
- WHEN the panel shows the overall result
- THEN the new server counts all paths, and the old one never replaces an unknown intersection with an estimate.

#### Scenario: A silent recheck of someone else's run

- GIVEN a second UI process subscribes to another party's stream recheck while the original progress_json stays put
- WHEN the recheck wrote checked in place of error and the intersection grew
- THEN the snapshot comparison for the foreign run accounts for the exact checkedByAll from the full registry
- AND SSE delivers the new counter and gates without paths or excerpts, even though the old progress_json counters did not change.

### Requirement: Showing a missing checked-by-all field

A missing field from an old server MUST show as checked by all unavailable. Live progress
MUST replace the earlier detail; a missing field in live progress MUST NOT bring back a stale
detail number.

#### Scenario: No number when an old server omits the field

- GIVEN the panel of a running scan shows "checked by all N"
- WHEN progress arrives without the field
- THEN the label changes to "checked by all unavailable" and the old number does not stay.

### Requirement: pi coverage from history matches the report

A user of the dashboard or a report from history MUST see the same file status in the `pi` stream's
coverage as in the CLI `scan`'s `summary.json`: an unread file and a technical skip are
`skipped`, an error is `errors`. A run without `pi` MUST NOT give a file that stream's status. A
`pi` follow-up on a finished scan MUST write the status of a file that `pi` does not receive, together
with that file's record, without waiting for the stream to enter the scan's stream list.

#### Scenario: A binary file with pi on

- **GIVEN** a finished run with the `oss` and `pi` streams over a text file and a binary file
- **WHEN** coverage is read from history
- **THEN** `pi` shows `checked: 1, skipped: 1, errors: 0`.

#### Scenario: pi follows up on a scan with oss

- **GIVEN** a scan with the `oss` stream over a binary file, a symbolic link, and an unreadable file
- **WHEN** the dashboard starts a `pi` follow-up
- **THEN** all three files have a `pi` stream status: skips in `skipped`, the read error in the `errors` coverage.

### Requirement: Pi coverage on stop and resume

History MUST persist the Pi state and stream status for each file excluded at read time during a Pi
follow-up, even if the operator stopped the run before text files were checked. On a read error
in a run without Pi, history MUST keep the earlier Pi coverage and record the file error. If a
new path has no Pi coverage yet, it stays empty.

#### Scenario: Stop after reading the binary file

- **GIVEN** a scan with the OSS stream and a binary file
- **WHEN** the operator starts a Pi follow-up and stops it after the file was read
- **THEN** history keeps for the file the Pi stream status `skipped` and the state `technical-skip` with reason `file-excluded`; the run stays stopped.

#### Scenario: A read error on the next run without Pi

- **GIVEN** a Pi follow-up finished and wrote `checked` for the file
- **WHEN** in a run without Pi the read of this file fails
- **THEN** history shows the read error, while the file state and the Pi stream status keep the value `checked`.

### Requirement: Resume for a detector that depends on group paths

When resuming a detector with `dependsOnPaths`, the scanner MUST reuse the earlier result only if both the content and the group's path set match. If the earlier check's path set is unknown or changed, the scanner MUST check the current group. For detectors whose result depends on content alone, the old rules stand.

#### Scenario: Another path joins the group of the same SHA

- **GIVEN** the result of a detector that considers file names was stored for one path
- **WHEN** on resume a second file from the original list has the same bytes and falls in the same group
- **THEN** the scanner checks the group with both paths; on the next resume with the same paths it may use this result.
