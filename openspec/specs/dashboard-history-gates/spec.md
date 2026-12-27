# dashboard-history-gates Specification

## Purpose

This spec covers the check ribbons: reading them in the API and the scan details, managing
them, and progress over a subscription. Split out of `dashboard-history`; the shared rules
for this area live there.

## Requirements

### Requirement: The scan feed and reading the checks

The feed MUST use the `--run` token for the progress fill and the `running` badge (amber stays
accent/medium/deadline).

#### Scenario: A running scan wears the --run token

- WHEN a scan is running
- THEN its progress fill and `running` badge wear the `--run` token, not the
  accent color.

### Requirement: One live area for the scan feed

`EtaLine` MUST NOT have a role; the single hidden `div role="status" aria-live="polite"` MUST
mount immediately, change text no more than once per 10 s, and immediately on events (the same
place for "Copied", tool state changes, and the outcome — each `stream:state` is announced once,
deduplicated by the `stream:state` key); the progress bar MUST have an `aria-valuetext` like
"1 201 of 2 762 files, 43 percent". The severity summary MUST come from `counts.bySeverity`.

#### Scenario: One live area

- GIVEN a live scan
- WHEN the feed renders
- THEN the DOM holds exactly one `role=status`, ETA is plain text, and the
  progress bar has `aria-valuetext` in words.

#### Scenario: A state change is announced once

- GIVEN a live scan where stream `pi` moves to `stalled`
- WHEN the state changes
- THEN the live area announces "pi stalled" at once; no repeat announcements
  without a state change.

### Requirement: The Stop scan button in the feed

There MUST be only one `Stop scan` button — in the feed, two-step ("Stop scan? [Stop] [Keep running]")
with focus on "Keep running". Stream rows MUST be rendered by the Tools panel (the requirement
"The Tools panel" in spec dashboard-history-preflight). The overall bar — NightScale with a "settled" fill: the settled number large,
"checked by all" small; the label "settled S of T · checked by all C (unique files)"; ETA hidden
when a stream has stalled or failed.

#### Scenario: Stopping in two steps

- GIVEN a live scan
- WHEN "Stop scan" is pressed
- THEN an inline prompt shows with focus on "Keep running"; "Keep running"
  closes the prompt without a POST, "Stop" sends one POST.

### Requirement: Number formatting and the phase log

Numbers use `tabular-nums`, no `transition: all`, and pulse only under `motion-safe`; the gray
skipped segment and the error segment use hatching with contrast no lower than 3:1. The phase log
MUST live in a closed `<details>`, carry `aria-live="off"` with focus, and fold back-to-back
duplicates ("scan × 3").

#### Scenario: The phase log is closed and folds repeats

- GIVEN phase `scan` entered the log three times in a row
- WHEN the user opens the phase log, closed by default
- THEN they see one row "scan × 3"; the log can take focus (`tabindex="0"`) and never speaks on its
  own (`aria-live="off"`).

### Requirement: Check ribbons in the API

`ProgressDto.gates?` and `ApiScanDetail.gates?` MUST carry `Record<stream, {state, errors,
pendingFiles, attempt?, maxAttempts?, lastError?}>`, computed by one server function from
`files`/`scan_runs`/`stream_state_json`/the live tracker. `skipped` MUST mean "skipped and the
scan still runs", `awaiting-finish` — "skipped and the scan finished", `retrying` — "a catch-up
run is in flight or leftover files await one". The client MUST compute `stalled` itself from
`streamActivity`.

#### Scenario: The checks of a finished scan with a skip

- GIVEN a finished scan: `agw` skipped, `oss` checked
- WHEN `GET /api/scans/:id`
- THEN `gates.agw.state` is `awaiting-finish` and `gates.oss.state` is `ok`.

### Requirement: Counting unread files in errors

`errors` MUST count errors the way coverage does: an unread file is in `errors` but not in
`pendingFiles`, and it does not mean retry attempts were spent.

#### Scenario: An unreadable file in the checks

- GIVEN a finished scan with one file that could not be read
- WHEN `GET /api/scans/:id`
- THEN the stream's `state` is `errors`, `errors` is 1, `pendingFiles` is 0, and `attempt` is absent.

### Requirement: Managing the checks in the scan details

The stream bar in the scan details MUST show each stream a glyph + word from `gates[stream]`:
`running`, `ok`, `N errors`, `skipped`, `awaiting finish`, `retrying N/M` (without an attempt —
just `retrying`); with `lastError` there MUST be one human sentence from `model/error-words.ts`
with the stream named as in the rest of the UI (no special "AGW"/"Pi"). The state MUST read in
words, not by color alone.

#### Scenario: A row for each state

- GIVEN a scan with checks `running`, `ok`, `errors`, `skipped`,
  `awaiting-finish`, `retrying`
- WHEN the scan details are open
- THEN each row carries its glyph and word ("2 errors",
  "awaiting finish", "retrying 2/3"), and the row with `lastError` shows a
  dictionary sentence, not a code.

### Requirement: Stream row order and kept focus

Rows MUST go in the order AGW, Pi, oss, the rest alphabetically, and a row's key is the stream
name; refreshing the checks MUST NOT reset focus. A row without buttons MUST NOT render an empty
`<p>`. The Retry button MUST appear only for `errors` with `pendingFiles` above zero on a finished
scan (for `running` the server answers 409; during the request — "Retrying…" + `aria-busy`); with
`awaiting-finish` and `retrying` there MUST be no Retry button (the catch-up is "Finish skipped"
only).

#### Scenario: Retry finishes the leftovers

- GIVEN a finished scan where the `agw` check is `errors` with pending files
- WHEN Retry is pressed on `agw`
- THEN `POST /api/scans/:id/streams/agw/retry` goes out, and during the request
  the button reads "Retrying…" with `aria-busy`.

#### Scenario: Retry only on a finished scan

- GIVEN a running scan with the `agw` check in `errors`, or a finished scan with
  the `pi` check `awaiting-finish`, or the `oss` check `retrying` with `errors>0`
- WHEN the scan details are open
- THEN there is no Retry button (on `running` the server answers 409, and the
  catch-up of a skip is "Finish skipped" only).

#### Scenario: An unreadable file gets no retry

- GIVEN a finished scan where the `oss` check is `errors` from an unreadable file and `pendingFiles` is 0
- WHEN the scan details are open
- THEN there is no Retry button (the server would refuse).

### Requirement: The Skip button while scanning

The Skip button exists only while the scan is `running` with a live lock (`interrupted` MUST hide
Skip; a server without a lock answers `not-running`), and the stream is `running` or `stalled`
(the client computes `stalled` itself from `streamActivity`). There MUST be no Undo: after a
successful Skip the row reads `skipped` without Retry/Skip buttons, and "Finish skipped" appears
when the scan finishes (`awaiting-finish`).

#### Scenario: A skip with no Undo

- GIVEN a running scan with a live lock and the `pi` check `running`
- WHEN Skip is pressed on `pi`
- THEN `POST /api/scans/:id/streams/pi/skip` goes out, and the row then
  reads `skipped` without Retry/Skip buttons; "Finish skipped" appears once
  the scan finishes (`awaiting-finish`).

#### Scenario: Skip hides without a live lock

- GIVEN a running scan with `interrupted: true` (no live lock) and the `pi` check
  `running`
- WHEN the scan details are open
- THEN there is no Skip button (the server would answer `not-running`).

### Requirement: One POST per Retry/Skip click

Repeat clicks on Retry/Skip/"Finish skipped" MUST send one POST; the buttons MUST NOT become
`disabled` (that would reset focus). At scan level, with `awaiting-finish`, there MUST be "Finish
skipped (<streams>: N files)". A server failure MUST show a `role="alert"` under the stream row
("Retry failed: \<message\>. The gate is unchanged."), and the button MUST stay. When the server
omits `gates` (an old server), there MUST be no buttons and the UI MUST NOT break.

#### Scenario: A double click sends one POST

- GIVEN a finished scan with the `agw` check in `errors`
- WHEN Retry is clicked twice in a row
- THEN one `POST /api/scans/:id/streams/agw/retry` goes out, the button
  does not become `disabled`, and focus is not reset. The same holds for
  Skip and "Finish skipped".

#### Scenario: Finish skipped gathers the skipped work

- GIVEN a finished scan with the `pi` check `awaiting-finish` (3 files)
- WHEN "Finish skipped (pi: 3 files)" is pressed
- THEN `POST /api/scans/:id/finish-skipped` goes out.

#### Scenario: A failure keeps the button

- GIVEN a finished scan with the `agw` check in `errors`
- WHEN the retry fails
- THEN a `role="alert"` under the row shows the failure text and the phrase about
  the unchanged gate, and the Retry button stays in place.

#### Scenario: An old server without gates

- GIVEN scan details without `gates`
- WHEN the page is shown
- THEN there are no Retry/Skip buttons, and everything else shows as before.

### Requirement: The outcome of a scan with skipped streams

The scan outcome (`model/run-outcome.ts`) MUST account for `skipped`/`awaiting-finish`: a clean
scan with a skipped stream MUST NOT be called "Completed" and MUST NOT carry "with errors" —
instead it reads "⊘ Completed — \<stream\> skipped (N files waiting)"; a scan where the stream also
has `errors>0` stays "Completed with errors". Controls are mouse and keyboard only: every action
MUST be a native button (Tab/Enter).

#### Scenario: A skipped stream spoils the outcome honestly

- GIVEN a finished clean scan with the `pi` check `awaiting-finish`
  (3 files, no errors)
- WHEN the scan details are open
- THEN the outcome is "⊘ Completed — pi skipped (3 files waiting)", with no
  words "with errors".

#### Scenario: A skipped stream with errors stays with errors

- GIVEN a finished scan where the `pi` check is `awaiting-finish` and the stream
  also has `errors>0`
- WHEN the scan details are open
- THEN the outcome is "Completed with errors" with a phrase about `pi skipped`.

### Requirement: Fresh checks in the progress of an open subscription

Every live SSE `progress` event MUST carry gates computed from the current history and the
active job at the moment of the event (with the shared cache of periodic events allowed, see
below). The initial snapshot and later events MUST use the shared computation.

#### Scenario: A check changes within the current subscription

- GIVEN an open live SSE subscription and a stream with an error
- WHEN a successful retry changes the history and the retry number
- THEN the next progress carries the new state, errors, pendingFiles, and attempt
- AND done closes the connection.

### Requirement: Coalescing progress events of the active job

`progress` events of the active job MAY be coalesced: the first event of a window MUST go out at once, and later ones in the window MUST be replaced by the latest snapshot, and window-driven events MUST stay at least a second apart; the last snapshot MUST be sent before `done`. Three sends skip the interval rule: the initial snapshot on connect, the deferred flush right before `done`, and the newest snapshot after the socket buffer frees.

#### Scenario: Frequent progress events coalesce, and the last one arrives before done

- WHEN an active dashboard scan sends several progress events in a row and then finishes
- THEN the first goes out at once, of the rest only the latest snapshot, and it is sent before
  the `done` event.

### Requirement: The newest snapshot when the socket buffer is full

If a client's socket buffer is full, the server MUST NOT write or compute intermediate snapshots for
it: only the newest MUST be kept, and it MUST be written once the buffer frees. The `done` event
MUST end the connection as before and MUST NOT be skipped.

#### Scenario: A slow client

- GIVEN a subscriber whose socket buffer is full
- WHEN new progress events arrive, then done
- THEN only the newest snapshot is kept for it, it is written after the drain, and done always arrives.

### Requirement: One gates computation for a run's subscribers

Subscribers of one run MUST share the gates computation only for periodic `progress` events: for
the same progress snapshot, retry state, run status, live flag, skipped streams, and run history
the result MAY be reused for no longer than one second, and a change of any of them MUST recompute
the gates. The initial snapshot on connect and the deferred flush before `done` MUST NOT take
gates from the shared computation: they recompute.

#### Scenario: A burst of progress events

- GIVEN an open live SSE subscription and a thousand progress events in a row
- WHEN the one-second window has not expired
- THEN the file table is read at most once per window
- AND the deferred last snapshot is sent before done.

#### Scenario: Several tabs on one run

- GIVEN three open live SSE subscriptions on one run and one progress snapshot
- WHEN each receives a progress event
- THEN the file table is read once and all three events carry gates
- AND a change of the snapshot, the retry state, or an expired second triggers a new computation.

#### Scenario: The flush before done skips the cache

- GIVEN tab A cached gates with status "running" less than a second ago, and tab B's socket buffer is full and holds a deferred snapshot
- WHEN the buffer frees before `done`
- THEN that snapshot's gates are recomputed from the current history, not taken from the cache.

### Requirement: Follow chained jobs on the same scan

After Finish skipped the live panel MUST follow each successive run on the same scan.
A terminal event ends one run, not the whole chain.
While a job is active, the header and badge MUST show Running using current job progress, even if the scan still reports completed.

#### Scenario: Two skipped streams finish in sequence

- GIVEN two streams awaiting completion
- WHEN the operator chooses Finish skipped once and both runs succeed
- THEN the second run receives live progress and the final outcome replaces the controls without a reload.

#### Scenario: The next job starts before its run appears

- GIVEN the first job sent `done` and its completed run is still the last row
- WHEN scan detail reports an active job in preflight
- THEN the panel subscribes again and refreshes detail while the job is active
- AND if the stream disconnects, polling reflects the latest gates and removes Skip for a skipped stream.

### Requirement: Unchecked files after a stop

The dashboard SHALL exclude unfinished work from settled counts and offer
Finish skipped for a stopped stream job. Known file exclusions and selection
rules SHALL stay settled. Ordinary stops SHALL retain Resume scan.

#### Scenario: Another tool finishes

- GIVEN a stopped stream checked 16 of 60 files
- WHEN another stream finishes
- THEN the first still shows 44 waiting and can finish those files.

### Requirement: Recover unfinished retries

The server SHALL clear a skip only in the transaction opening its run. Failed or abandoned retries with eligible files SHALL remain available to Finish skipped and prevent a completed export. Only the latest running job can hold the live lease. OSS tools SHALL settle independently. Empty files SHALL NOT wait for Pi.

#### Scenario: Startup refused

- **WHEN** inputs changed or Stop arrived before launch
- **THEN** Finish skipped can retry the same streams after the cause is removed

#### Scenario: A different tool finishes

- **WHEN** fio finishes after gitleaks stopped
- **THEN** the OSS gate still offers completion of gitleaks

### Requirement: Explain remaining work

The dashboard SHALL name an unfinished OSS tool without a zero count, identify the current live stream and remaining files during a retry, and exclude waiting skipped files from running progress. A missing target folder SHALL return 422 not-a-repo without the saved path.

#### Scenario: A retry runs under a completed scan

- **WHEN** Pi still has 45 files pending on its live retry
- **THEN** the header shows Pi running with 45 files remaining until the next snapshot

### Requirement: Current file evidence across tool runs

A success mark SHALL require every selected tool to have checked every file's current content.
An interruption SHALL preserve prior errors until a new result replaces them. A retry SHALL
target the unfinished tool. The catalogue, its filters and the report SHALL agree on file
verdicts, and the report SHALL count waiting files as incomplete checks.

#### Scenario: A successful sibling does not clear an error

- **GIVEN** gitleaks failed on one file and FIO then checked all files
- **WHEN** the operator retries OSS
- **THEN** gitleaks checks the failed file and the error remains visible if that retry stops

#### Scenario: The content changes

- **GIVEN** only AGW has checked the new content of a file previously checked by OSS
- **WHEN** the operator filters the catalogue or exports the report
- **THEN** the file waits for OSS and is excluded from clean files

### Requirement: Counts during retries and after routine skips

During a retry the panel SHALL retain the stored error count until results replace it.
Completed scans with routine skips SHALL count each affected path once across all streams.
An empty scan SHALL use the skipped outcome.

#### Scenario: A retry has just started

- **GIVEN** one file has an error
- **WHEN** a retry starts with zero new errors
- **THEN** the panel still shows one error until the file is checked again

#### Scenario: Routine skips count paths once

- **GIVEN** a completed scan with 2000 files and no errors or waiting streams
- **WHEN** two streams skip the same image and check all other files
- **THEN** the headline reads "⊘ Completed — 1 of 2000 files skipped".
- **WHEN** a repository has no files
- **THEN** the outcome uses ⊘.
