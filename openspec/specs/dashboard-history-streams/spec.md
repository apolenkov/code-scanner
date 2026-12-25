# dashboard-history-streams Specification

## Purpose

This spec covers stream choice, the immutable file set, the batch Pi identity, stream
follow-up runs, skips, and stream auto-retry. Split out of `dashboard-history`;
the shared rules for this area live there.

## Requirements

### Requirement: The immutable original set of tracked files

When a scan is created, the system MUST save the full tracked-file set from the first repository listing, separate from the scan results in `files`. Each path MUST keep its path and Git mode; the SHA-256 of the original content MAY be saved after reading. The set, the available SHA-256 values, and an explicit completeness flag MUST be written atomically before any detector starts. The flag MUST tell a correctly empty set apart from an old record with no set at all.

#### Scenario: A correctly empty set

- GIVEN Git returned a complete, empty tracked set when the scan was created
- WHEN the scan is stopped and the user starts a missing stream
- THEN the follow-up is allowed and finishes with no files, and the empty set is
  not read as missing history.

### Requirement: The original path set during a follow-up run

Resume and a follow-up run MUST pick paths only from the saved original set, including paths
whose detector has not run yet. New tracked files that appeared after the scan was created MUST
NOT be added to this scan. If the tracked Git file list changed, the continuation MUST
say so and ask for explicit confirmation; after confirmation it still processes
only the paths of the original set.

#### Scenario: Follow-up after a stop that left files unchecked

- GIVEN a scan saved with a full original tracked-file set, stopped
  before some files were processed, and a new tracked file appeared in the working copy
- WHEN the user confirms the set change and starts a missing stream
- THEN the stream considers every path of the original set, including the ones
  never processed, and excludes new paths from the current checkout.

### Requirement: A missing path in the original set

A path missing from disk is handled by the existing read-phase rules and is not replaced with a
new path. Old records without a full original set MUST NOT have it rebuilt from the
`files` rows: those are incomplete results, especially stopped scans. Resuming or starting a
follow-up on such records MUST end with HTTP `422` and an error that the original set is
unavailable, before any detector starts. A complete empty set is a valid original set and is
not considered unavailable.

#### Scenario: An old record without the set

- GIVEN an old record holds results in `files` but has no completeness flag for a
  full original set
- WHEN a resume or a stream follow-up is requested
- THEN the API returns `422`, does not derive the set from the results table, and does
  not start detectors.

### Requirement: The dashboard always builds the batch Pi identity

Per decision D1 (`pi-configurable-provider`), a trusted file is the source of the Pi provider
fields. The `ui` command SHALL take its path only from the process argument `--config <path>`, with
the same flag and file parsing as `scan`. Browser requests, bodies, HTTP API parameters, and
environment variables MUST NOT set or change this path. The `serve` command MUST reject `--config`.

#### Scenario: A new dashboard scan carries +batch

- **WHEN** the operator launches `ui --config` with a full `pi` section and picks Pi in the form
- **THEN** the dashboard takes the provider from that file and builds the batch detector

#### Scenario: Trying to pick the config over HTTP

- **WHEN** a client sends a path in a scan-start request
- **THEN** the trusted path comes only from the process argument; without it the `pi` section from the repository is ignored

#### Scenario: A follow-up to a scan with Pi

- **WHEN** the operator opens history in a new `ui` process with the same config and adds a stream to a scan with Pi
- **THEN** the server checks the original fingerprint against this config and starts the added stream

### Requirement: Stream configuration for history

On start, resume, original-scan fingerprint checks, and a stream follow-up, the dashboard SHALL
use this config and the streams the operator chose. For Pi, the preflight check SHALL name the
missing fields of the `pi` section. Without the flag, the old rules about trusting the target
repository's file stand. The dashboard MUST always build the `pi@…+batch` detector version,
including when the file says `piBatch: false`. The API MUST NOT accept a mode switch.

#### Scenario: The dashboard checks Pi against the operator's config

- GIVEN the dashboard runs with `--config` whose `pi` section is incomplete, while the
  repository has its own `pi` section
- WHEN a scan with `pi` starts, resumes, or gets a `pi` stream
- THEN the check uses the operator's config, names the missing fields by name, and the
  repository section has no effect.

### Requirement: Stream choice and a stream follow-up on history

The launch interface MUST offer stream switches: `agw`, `pi` (agent), and `oss` (open-source
tools, where each tool can also be picked on its own). There is no `laya` switch, no `pi`
mode choice, and no selection threshold; a request with `piMode:"triage"` or a `laya` stream
MUST be rejected with an explicit "removed" error.

#### Scenario: Removed streams and modes are not offered

- GIVEN a dashboard, a scan start, or a stream follow-up on history
- WHEN the user opens the stream choice
- THEN there is no `laya` switch or `pi` mode switch; a direct API request with
  `piMode:"triage"` or a `laya` stream is rejected.

### Requirement: Adding a missing stream from history

For a scan from history, a **stream follow-up** MUST be available: one can pick a stream the run
did not have (for example `agw`), run it over the immutable original set of tracked files, and
merge the result with the old one. Findings merge by the shared rules, detector attribution is
kept, and merged findings are recomputed. For OSS, the exact subset key (`oss:fio` or
`oss:gitleaks`) MUST be stored separately from the `oss` base coverage marker in the scan summary.

#### Scenario: Adding Omni to an old scan

- GIVEN a scan without agw in history
- WHEN a follow-up `agw` is chosen
- THEN only agw runs over the same tracked files; the result is
  consolidated: the scan's findings update (union + merge), coverage.agw
  fills in, and history records the added stream.

### Requirement: The real coverage of OSS tools

The base `oss` marker alone MUST NOT mean every OSS tool ran. The UI MUST rebuild the real
coverage from the original request and the finished exact run keys. The combined subset
`oss:fio+gitleaks` canonicalizes to `oss`; separate `oss:fio` and
`oss:gitleaks` stay separate keys. The preflight check MUST test `fio` and `gitleaks`
availability separately: one tool failing MUST NOT block choosing or running
the other.

#### Scenario: Partial OSS coverage

- GIVEN history holds only a finished `oss:fio`
- WHEN the UI shows coverage and the user starts a follow-up `oss:gitleaks`
- THEN the UI does not count `gitleaks` as done from the base `oss` marker,
  keeps both exact results, and the summary shows the base
  `oss` coverage.

### Requirement: Skipping a stream on the fly

`POST /api/scans/:id/streams/:stream/skip` MUST interrupt only that stream of a running scan;
the other streams MUST run to the end. The skipped stream's unfinished groups MUST stay
without a done-key (`groups_done` is written only for `checked`), and the stream MUST release its
admission-window slots, or the groups hang.

#### Scenario: One stream skipped, the rest finish

- GIVEN a running scan with the `agw` and `oss` streams where `agw` is stuck
- WHEN `POST /api/scans/:id/streams/agw/skip`
- THEN the answer is `200 {skipped: "agw"}`, the scan completes as `completed`,
  the `agw` groups have no done-keys, and the `oss` groups are checked.

### Requirement: Stream skip errors by status

Skipping a scan that does not exist MUST return `404 scan-not-found`, skipping on a scan that is
not running `409 not-running`, a repeated skip and a skip of a finished stream
`409 stream-not-skippable`, and an unknown stream `422 invalid-request`.

#### Scenario: A repeated skip is rejected

- GIVEN a stream is already skipped
- WHEN `POST .../skip` arrives again
- THEN `409 stream-not-skippable`, and the run does not change.

### Requirement: Clearing a stream's leftovers

`POST /api/scans/:id/streams/:stream/retry` (one stream) and `POST /api/scans/:id/finish-skipped`
(all skipped ones) MUST rerun only the groups without a done-key for that stream and answer
`{jobId}`. Retry MUST clear the skipped flag (it is also the Skip's Undo). Both modes MUST work for
`completed` and `failed` scans and MUST answer `409` for `running` (only skip is available there).
A busy slot MUST return `409 scan-already-running`.

#### Scenario: A retry finishes only the failed stream's leftovers

- GIVEN a finished scan where stream `agw` returned `error` on the groups of file `b.ts`
  and every other group is checked
- WHEN `POST /api/scans/:id/streams/agw/retry`
- THEN the answer is `202 {jobId}`, and after it finishes `groups_done` grew
  only by `*|agw` keys and file `b.ts` is checked by stream `agw`.

#### Scenario: finish-skipped finishes every skipped stream

- GIVEN a finished scan with skipped `agw` and `oss`
- WHEN `POST /api/scans/:id/finish-skipped`
- THEN the streams run one by one, the flags clear, and the files of both
  streams get checked.

### Requirement: Preserving fingerprints and progress counters

Fingerprint checks and `configHash` MUST stay; `request_json` MUST NOT change. During a catch-up
of one stream, the `progress_json` counters of the other streams MUST NOT be zeroed. A stream
with no leftovers and no flag MUST return `422 invalid-request`; an unknown stream likewise
`422 invalid-request`.

#### Scenario: Nothing to finish — an invalid-request refusal

- GIVEN a stream of the scan has no unfinished groups and is not skipped
- WHEN the client asks to finish this stream
- THEN the answer is `422 invalid-request`, and the saved `request_json` does not change.

### Requirement: Automatic retry of erroring streams

After the main pass, groups where a non-skipped stream returned `error` MUST be retried for that
stream alone — up to N attempts with a pause of `2 s × attempt number` (clocks are injected). N MUST
be read from `CODE_SCANNER_RETRY_ATTEMPTS` in the composition root (`apps/cli`), not in the
application layer: default 2, `0` disables, maximum 5, garbage yields the default and one warning.
In-process retries of `pi` and `agw` MUST stay as they are.

#### Scenario: A flaky detector recovers within the budget

- GIVEN a detector that fails K times with a budget of N attempts, K<N
- WHEN the run executes
- THEN the outcome is `checked`, K pauses happened, with delays `2s, 4s, …`.

#### Scenario: Budget spent — an honest error

- GIVEN a detector that fails K times with a budget of N attempts, K≥N
- WHEN the run executes
- THEN the outcome is `errors`, N pauses happened, and the gate reports `attempt = N`.

### Requirement: No automatic retry without RunManager

A bare `code-scanner scan` (no RunManager) MUST NOT get auto-retry. A skipped stream MUST
NOT be retried.

#### Scenario: A skipped stream and a CLI scan never retry on their own

- GIVEN a stream was skipped by the operator, or the scan ran as `code-scanner scan`
- WHEN the main pass ended with errors
- THEN the skipped stream is not restarted, and the CLI scan has no repeat passes.
