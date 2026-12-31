# dashboard-history-progress Specification

## Purpose

This spec covers the run's live progress on the server and in history: events,
snapshots, time estimates, and stalled streams. Split out of `dashboard-history`;
the shared rules for this area live there.

## Requirements

### Requirement: Live progress and stop

A running scan MUST push progress to the dashboard through server events (SSE) or an API poll:
`{done, total, perStream{checked,skipped,errors}, streamActivity?, current phase}` — the progress bar
updates without a reload. `streamActivity` is an optional `<stream> → <epoch ms>` map of
the last change to a stream's counters; a stream that has not moved has no entry.

#### Scenario: Progress of a running scan updates without reload

- WHEN a dashboard-launched scan is running and stream counters change
- THEN the progress bar updates on the open page, and `streamActivity` holds a change time
  only for streams that moved.

### Requirement: Stopping a scan by button or deadline

The user MUST be able to stop a scan with a button: a cancel signal `AbortSignal` is passed to every
`detector.scan`, or MUST be able to set a **stop deadline** (for example "until 07:00" — for overnight
windows): once it arrives, the scan MUST finish the current detector calls after the configured grace
period, record the status `stopped(deadline|manual)`, and save partial results.

#### Scenario: The overnight window

- GIVEN a scan started with a deadline of 07:00
- WHEN the deadline hits at 40% of files
- THEN the scan is stopped, history shows `stopped(deadline)` with 40% progress,
  and partial findings are saved.

### Requirement: A terminal progress event and stable dedup

Watching a foreign run MUST end with a terminal `done` event,
even if the scan row is gone by the time of the poll (deleted or expired): the subscriber
MUST NOT sit on a keep-alive. Progress-event dedup MUST
compare the observed state (`done`, `total`, `perStream`,
`streamActivity`, `phase`) and MUST NOT count the `at` timestamp.

#### Scenario: The row vanished during the subscription

- GIVEN an active subscription to a foreign run's progress
- WHEN the scan row disappears
- THEN a `done` arrives with a definite status

#### Scenario: The timestamp moves, the data does not

- GIVEN a subscription where only `at` changes on each tick
- WHEN several poll intervals pass
- THEN the listener is not called

#### Scenario: Counters move without done growing

- GIVEN a subscription to a foreign run whose `done`/`total` do not change,
  but a stream's counter triple shifts (for example `skipped → checked`)
- WHEN a poll interval passes
- THEN the listener is called with the new snapshot

### Requirement: A live-progress snapshot in history

Writing progress to history MUST store in `scans.progress_json` the snapshot
`{"perStream": {<stream>: {checked, skipped, errors}}, "streamActivity": {<stream>: <epoch ms>}, "files": <file count>}`
in full, in the same owner-checked UPDATE — no `json_patch`. The snapshot MUST hold only
stream keys and numbers: paths, excerpts, and free text MUST NOT be stored there. `files` is the
number of files the stream counters count over (sum of group paths + read skips).

#### Scenario: Stream counters are saved to history

- GIVEN a run writes progress with stream counters
- WHEN the event is recorded
- THEN reading the scan row returns `perStream` and `streamActivity`.

#### Scenario: The file denominator is saved to history

- GIVEN a run over 25 groups and 26 files
- WHEN a progress event is recorded
- THEN reading the scan row returns `files=26`.

#### Scenario: Resume clears the progress snapshot

- GIVEN a finished scan with a written `progress_json`
- WHEN `reopenScan` runs
- THEN `progress_json` is reset and stale markers do not survive the resume.

The `scans.progress_json` snapshot MUST be written only by main runs and by
add-stream: a catch-up run (retry/finish-skipped) MUST NOT overwrite the
snapshot — its progress is visible only live through the job, so other
streams' counters MUST NOT be zeroed. `reopenScan` MUST NOT clear
`stream_state_json` (unlike `progress_json`).

#### Scenario: A catch-up run leaves other progress alone

- GIVEN a finished scan with an `oss` progress snapshot
- WHEN the `agw` stream is retried
- THEN `progress_json` keeps the `oss` counters and `agw` findings
  are appended.

### Requirement: The stream activity marker

The marker `streamActivity[<stream>]` MUST update only when the stream's counter triple as a whole
changes (a rebalance with an unchanged sum is also movement); a stream that has not moved gets no
marker, and a stream with no entry has none. `reopenScan` MUST reset `progress_json`: a resumed
run starts from a clean snapshot. Rows with `progress_json = NULL` MUST read as "no snapshot".

#### Scenario: A stream that has not moved gets no marker

- GIVEN a run where the `pi` stream never moved its counters
- WHEN all progress events are written
- THEN `streamActivity` has no entry for `pi`.

### Requirement: A foreign run's progress from the history snapshot

A `ui` watching another process's run (a scan row without a local owner) MUST pass the
saved `perStream` and `streamActivity` from `progress_json` in the progress DTO and in
events — through a shared row parser, not a second parser. When `progress_json` is missing,
behavior MUST be as before (empty `perStream`). A run owned by the local
manager MUST keep serving full progress from memory without degradation.

#### Scenario: A foreign CLI scan shows stream counters

- GIVEN a CLI-launched scan with a written `progress_json`
- WHEN the `ui` of another process serves observed progress
- THEN it shows the same `perStream` and `streamActivity` as the writer's.

#### Scenario: A scan without a snapshot behaves as before

- GIVEN a running scan without `progress_json` (an older writer version)
- WHEN the `ui` observes progress
- THEN it serves `done`/`total` and an empty `perStream`, and events do not throw.

### Requirement: Time estimates and the no-movement sign in the dashboard

The dashboard MUST estimate the time remaining (ETA) from a window of the latest progress
samples (~60 s) and MUST NOT show ETA at zero speed, with too few samples, at `done >= total`, or
when any chosen stream has stalled (`stalled`) or failed (`failed`, `done with errors`): an
average-rate estimate lies while one tool is silent. Round remaining minutes before splitting into
hours and minutes; a displayed hour MUST NOT contain 60 minutes.

#### Scenario: ETA hidden at zero speed and too few samples

- GIVEN a scan `running` with no speed samples collected in the ~60 s window
- WHEN the dashboard computes ETA
- THEN no ETA is shown.

#### Scenario: ETA hidden when a stream has stalled

- GIVEN a scan `running` where the `pi` stream is marked "no movement"
- WHEN the dashboard computes ETA
- THEN no ETA is shown.

### Requirement: The stream no-movement sign

A stream MUST be marked "no movement" only while the scan has status `running` and more than 120 s
have passed since the base marker; the base marker is the stream's entry in `streamActivity`, and
with no entry it is `sinceAt` (the `at` marker of the first progress event with
`phase.name === "scan"`, otherwise `scan.startedAt`). A stream with no entry and no base marker
MUST NOT be marked. The thresholds are the client's call: the server stores timestamps only.

#### Scenario: A stream with no movement for over 120 seconds is marked

- GIVEN a scan `running` where the `agw` entry in `streamActivity` is older
  than 120 s and `oss` has a fresh entry
- WHEN the dashboard renders progress
- THEN `agw` is marked "no movement" and `oss` is not.

#### Scenario: A chosen stream with no entry ages from the scan phase start

- GIVEN a scan `running` where the `pi` stream has no `streamActivity` entry and
  the first event with `phase.name === "scan"` was more than 120 s ago
- WHEN the dashboard renders progress
- THEN `pi` is marked "no movement" ("no result for N min").

#### Scenario: A finished scan marks no streams

- GIVEN a scan in a terminal status
- WHEN more than 120 s have passed since any `streamActivity` marker
- THEN there is no "no movement" mark.

### Requirement: files in ProgressDto

`ProgressDto` MUST carry an optional `files` — the number of files the stream counters
count over (sum of group paths + read skips). The server MUST thread it through
`ScanProgress`/`progress_json`/`ui/job`/`central/run-progress`/`ui/foreign-run`; old
snapshots without `files` MUST still read. The client type, guard, and strict
`contract-sync.test.ts` MUST stay in sync. Without `files`, the client MUST behave as in P1
(the `total` denominator with clamp).

#### Scenario: A finished oss does not sit at zero

- GIVEN a scan over 25 groups and 26 files where `oss` checked 26 files
- WHEN the client computes settled with `files=26`
- THEN the overall bar shows settled by files, not 0% by groups.

### Requirement: Missing selected stream coverage stays unsettled

While showing current running or stopped progress, a selected stream without coverage MUST
contribute zero settled files to the overall count, unless its gate explicitly excludes it.
An active retry without counters MUST NOT inherit another stream's progress.

#### Scenario: A selected stream has not reported counters

- GIVEN two selected streams, one has checked all files and the other has no coverage entry
- WHEN the dashboard displays the overall progress
- THEN zero files are settled across the two streams; the existing skipped-gate and active-retry rules still apply.

### Requirement: Terminal streams do not age into stalled

The dashboard MUST compute `stalled` only for streams with unfinished work. Gates `ok`,
`skipped`, and `awaiting-finish` MUST NOT get `stalled` or the Skip button, regardless of
how old the last result is. Gates `running`, `errors`, and `retrying` with `pendingFiles > 0` MUST
keep the ability to age; when `gates` are absent, a stream fully accounted for by counters MUST
keep `done`, `failed`, or `done with errors`.

#### Scenario: A neighboring stream continues the scan after a skip

- GIVEN a running scan where one stream is skipped and the other has active leftovers
- WHEN more than two minutes pass with no new results from the skipped stream
- THEN the skipped stream gets neither stalled nor a second Skip; the active stream stays stalled without movement

#### Scenario: An error with pending leftovers

- GIVEN a running scan and an errors or retrying gate with pendingFiles above zero
- WHEN more than two minutes pass without that stream's results
- THEN Tools and Stream gates show stalled, and a permitted Skip remains available

#### Scenario: An old server without gates

- GIVEN a running scan without gates and one stream's results fully accounted for
- WHEN a neighboring stream keeps working for more than two minutes
- THEN the finished row keeps its result and is never announced as stalled

### Requirement: One stream-aging rule everywhere

The Tools panel, Stream gates, and live-area announcements MUST apply the same aging
restriction. The client-side Skip guard MUST reject a terminal gate even when the `stalled`
flag is wrong.

#### Scenario: A finished stream does not become stalled

- GIVEN a stream is already skipped, finished, or awaiting finish while another stream still works
- WHEN time passes without new results
- THEN the finished stream is not marked stalled.

### Requirement: The live panel follows the active job

With an active follow-up or retry on a saved terminal scan, the live panel MUST
use the running state until the done event, regardless of the saved scan.status. The done
event MUST win over the leftover activeJob snapshot. A job stream without streamActivity MUST
age from the job's launch time, and with no such marker from the first observation of its
id; the saved scan's age MUST NOT be used.

#### Scenario: A retry after a finished scan

- GIVEN a saved scan completed or stopped-deadline and an active job with incomplete results
- WHEN the job stream produces no results for more than two minutes
- THEN Tools and Stream gates show stalled and a permitted Skip; after done the stage turns terminal and Skip disappears

### Requirement: The base marker survives re-renders

A re-render and progress of the same job MUST NOT reset the base marker.

#### Scenario: New progress does not move the job's baseline

- GIVEN the panel of a running job is open
- WHEN the next progress for the same job arrives and the page re-renders
- THEN the "no results" count continues from the earlier base marker.
