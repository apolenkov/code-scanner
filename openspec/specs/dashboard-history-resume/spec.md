# dashboard-history-resume Specification

## Purpose

This spec covers resuming an interrupted scan and recovering a stream's leftovers.
Split out of `dashboard-history`; the shared rules for this area live there.

## Requirements

### Requirement: Resuming an interrupted scan

A stopped or interrupted scan MUST resume from where it stopped: results go into
history as groups finish. In a two-phase scan, pending Pi checks MUST NOT
appear clean. Each finished Pi group MUST persist its merged findings, verdict
and applicable resume keys without waiting for other groups. Resume MUST process only unprocessed groups — a
rerun does not rescan and does not re-ask detectors for groups already done
(content-hash + cache + history rows already written).

#### Scenario: An old empty result proves nothing clean

- GIVEN an interrupted scan with fingerprint `request/v1` and a finished group with no
  finding rows
- WHEN the current version tries to resume it in the `request/v3` era
- THEN the resume is refused before reading the group and its empty result;
  old history rows do not change, and no detector starts on its own.

#### Scenario: An incompatible fingerprint recomputes the run

- GIVEN an interrupted `full` scan and a resume with a changed Pi model
  id or revision
- WHEN the resume runs
- THEN stored `pi` results are not applied: the groups recompute,
  and old history rows stay unchanged.

#### Scenario: An interrupted full scan resumes after the upgrade

- GIVEN an interrupted `full` scan started before `triage` was removed
- WHEN the current version resumes it
- THEN the request fingerprint matches, and finished groups do not call detectors
  again.

An ordinary resume MUST NOT start streams from `stream_state_json`
(schema v10): the full fingerprint is kept without a rebase, skipped streams
are excluded at the dispatcher level, and their stored results MUST NOT
enter the resume map — otherwise a skipped stream would resume as if
checked. A skipped stream starts only through `finish-skipped` (all skipped
ones) or `retry` (one stream, the flag clears).

### Requirement: Recording filtered-out files for resume

Files filtered out before grouping (verdict `skipped` with reason `symlink`/`submodule`/`missing`
and read errors `file-stat-failed`/`file-read-failed`) MUST also be written to `files` as they are
processed — with the verdict, the skip reason, and the error code (`error_code`). They have no
resume keys, since detectors never ran; such files are re-read on resume. Each stream's status in
the row is recorded as `skipped`.

#### Scenario: A resume after a skip does not start the stream

- GIVEN a finished scan with a skipped `agw` stream
- WHEN an ordinary resume of the same scan runs
- THEN the `agw` detector is not called, there are no `*|agw` done-keys, the
  `skipped` flag stands, and the other streams run to the end.

### Requirement: Read errors in stream coverage

Files filtered out before grouping (verdict `skipped` with reason `symlink`/`submodule`/`missing`
and read errors `file-stat-failed`/`file-read-failed`) MUST count, in the coverage a user sees in the
dashboard and in a report from history, like this: a read error goes to every such stream's
`errors`, and the remaining such files to `skipped` — as in the CLI `scan`'s `summary.json`.

#### Scenario: An unreadable file in history coverage

- GIVEN a finished run: one file cannot be read for permission reasons, the second is a symbolic link
- WHEN the user opens the run in the dashboard or exports the report
- THEN the stream shows `errors` equal to 1 and `skipped` equal to 1.

### Requirement: Marking an interrupted scan

A scan left in status `running` without a live `run_lock` lease (the heartbeat went stale or the
lease row is gone) MUST be treated as interrupted by a crash: the owner holds the lease for the
whole run, so the lease is the only liveness oracle — not `scans.status`, not the PID. The
dashboard MUST mark such a scan as interrupted (`interrupted` in the API) and offer to resume it
instead of stop it.

#### Scenario: A live scan is protected from takeover

- GIVEN a scan runs in another process and its lease is fresh
- WHEN the dashboard opens this scan
- THEN the scan is not marked interrupted and no resume is offered for it.

### Requirement: Resuming an interrupted scan atomically

Resuming an interrupted scan MUST happen atomically under the caller's fencing ownership: still
open runs of a dead writer close as `failed` with reason `interrupted` in `detail_json`, recorded
groups and resume keys are kept, and only unfinished work runs.

#### Scenario: Night after night

- GIVEN a scan stopped at 40% (deadline)
- WHEN resume runs the next night on the same target
- THEN only the remaining ~60% processes; the final report matches a
  continuous run (`findings` and `files` identical).

#### Scenario: Resuming after a crash

- GIVEN a scan interrupted by a process kill at 2 of 3 groups, its lease
  heartbeat stale
- WHEN the user resumes the scan in the dashboard
- THEN the dead run closes as `failed` with reason `interrupted`, the
  recorded group does not call the detector again, the remaining group
  processes, and the final `findings`/`files` match a continuous
  run.

### Requirement: A live lease and the old modes

A scan with a live lease MUST stay unavailable for resume by another owner and MUST NOT be
marked interrupted. A run started in `triage` mode or with a `laya` stream (older versions'
data) MUST stay readable, but MUST NOT resume and MUST NOT accept a stream
follow-up: such a request is rejected with an explicit "mode/stream removed (ADR 0009)" error
before any result is read, and history rows do not change; a recheck requires a new scan.

#### Scenario: A clean recheck supersedes the stream's own partial finding

- GIVEN a stream run ended in error and stored a partial finding
  for content with the same SHA, while a neighboring stream stored its own finding
- WHEN the same stream cleanly rechecks the same SHA
- THEN the consolidated view holds no partial finding of that stream,
  the neighbor's finding stays, and the original history rows remain
  available for audit (marked superseded, never deleted).

#### Scenario: A triage or laya run neither resumes nor gets follow-ups

- GIVEN an old version's scan with `piMode:"triage"` or a `laya` stream
- WHEN the user tries to resume it or add a stream to it
- THEN the request is rejected with 422 `triage-removed` or `laya-removed` and a
  clear message about the removed mode or stream, the scan stays readable,
  and history rows are unchanged.

### Requirement: The fingerprint of full runs is kept

The request fingerprint for `full` runs MUST stay byte-for-byte the same (the `piMode` field
enters it as the constant `full`), so interrupted `full` runs from existing history keep
resuming. Until the same-scan C8/v7 recompute ships, a fingerprint from the `request/v1` era MUST
be refused before results are read under the current `request/v3`. This transitional refusal
leaves old history untouched and starts no automatic recheck; a recheck requires a new scan.

#### Scenario: A saved full scan resumes with its old fingerprint

- GIVEN history holds an interrupted `full` scan with a `request/v3` era fingerprint
- WHEN the user resumes it without changing settings
- THEN the fingerprint matches the stored one and results come from history.

### Requirement: Recognizing pre-batch scans

A scan recorded before `pi` batch mode became the default (the C8-era request's detector-list
signature differing only by the `+batch` suffix on `pi`) MUST, under the current default, be
refused at resume with `resume-mismatch` and MUST NOT accept a stream follow-up. This signature
MUST NOT join the same-scan recompute: switching the mode changes the proof contract for already
recorded results, so no same-scan recompute starts and history rows do not change.

#### Scenario: A pre-batch scan neither resumes nor takes a stream

- GIVEN history holds a scan with `pi` without `+batch`, whose fingerprint differs only by
  that suffix
- WHEN the user resumes it or adds a stream
- THEN the answer is `resume-mismatch`, and history rows do not change.

### Requirement: Refusing to resume an old scan

A scan recorded before `pi` batch mode became the default, recognized by the C8-era request's
signature — the detector lists differing only by the `+batch` suffix on `pi` — does not resume
under the current default; the refusal message MUST say so and hint at starting a new scan —
`code-scanner scan --no-pi-batch` keeps the old per-file identity and reuses its cache.

#### Scenario: A pre-flip scan is refused with a hint

- GIVEN a scan whose `pi` version lacks the `+batch` suffix, recorded before
  batch mode became the default
- WHEN the user tries to resume it or add a stream to it under the current
  default
- THEN the request is rejected with `resume-mismatch`; the message says the scan
  does not resume and carries `code-scanner scan --no-pi-batch` as the new-scan
  command in the old mode; no same-scan recompute starts, and history rows are unchanged.

### Requirement: Resuming opt-in era scans

Scans with a `pi@…+batch` version (the opt-in era) MUST keep resuming and accepting follow-up
runs under the new default, with no differences.

#### Scenario: A pi@…+batch scan resumes as usual

- GIVEN a scan recorded with batch mode once turned on by hand (`pi@…+batch`)
- WHEN it is resumed or gets a stream under today's default
- THEN there is no refusal because of the mode.

### Requirement: Resume never starts a skipped stream

An ordinary resume MUST NOT start streams from `stream_state_json`
(schema v10): the full fingerprint is kept without a rebase (`request_json` and
`configHash` do not change), and skipped streams are excluded at the
dispatcher level and MUST NOT enter the stored-results resume map.
A skipped stream starts only through `finish-skipped`
(or `retry`).

#### Scenario: A resume after a skip

- GIVEN a finished scan with a skipped `agw`
- WHEN an ordinary resume runs
- THEN the `agw` detector is not called, there are no `*|agw` done-keys, and the
  `skipped` flag stands.

### Requirement: Recovering leftovers per exact stream

Missing rows of the original manifest SHALL stay leftovers in terminal scans. A retry SHALL use
the last exact stream run with unchanged inputFp and detectorFp, including a completed run with
error tails. When a full scan's sameness is verified, recovery SHALL tell its baseInputFp apart
from a single stream's exact inputFp. Incompatible historical scans and streams, version
changes, and legacy keys without run_id SHALL NOT be recovered.

#### Scenario: An added stream with errors

- **WHEN** an AGW stream with successful groups and errors was added after an OSS-only scan
- **THEN** an AGW retry is allowed and processes only the leftovers

#### Scenario: A second retry without the cache

- **WHEN** the first single retry fixed some errors and kept the rest
- **THEN** the next retry recovers the successful groups of the full and single passes and calls the detector only for the remaining leftovers

#### Scenario: Groups never started after a stop

- **WHEN** a stopped or failed scan created no row for a path of the original manifest
- **THEN** the retry counts that path as a leftover

### Requirement: Resume fields fill independently

The client MUST fill path and streams once per resume id; late OSS default values MUST NOT refill
those fields. A saved tool set wins over defaults.

#### Scenario: A late tool list

- **WHEN** the operator edits the target after the resumed scan loads and the tool list arrives later
- **THEN** the edit stands and OSS gets available defaults
