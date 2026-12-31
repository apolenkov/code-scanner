# dashboard-history-progress-client Specification

## Purpose

This spec covers the client-side lifecycle of progress and jobs: announcements,
event ownership, stopping, and the scan outcome. Split out of `dashboard-history`;
the shared rules for this area live there.

## Requirements

### Requirement: The live area outlives the feed

The shared live area of the scan details MUST mount independently of the live
feed: on a finished scan, "Copied" and "Copy failed" MUST be announced
through it.

#### Scenario: A copy on a finished scan is announced

- GIVEN a finished scan copies a finding path
- THEN "Copied" is announced; if the clipboard fails, "Copy failed".

### Requirement: An honest scan outcome on the client

One outcome function over `status` + `coverage` + `counts` (`model/run-outcome.ts`) MUST
be used in the scan header, in the panel, and in the details badge:

```text
Completed (`✓`, every chosen stream has `errors = 0` and settled equals total), Completed with errors (`▲`, some stream has `errors > 0` and at least one stream has `checked > 0`; the reason is the top Problem spots group — or a chosen stream fell short of total files, with a reason like "agw never settled K files"), Nothing was checked (`✕`, every stream has `checked = 0` and there are errors), Skipped (`⊘`, no errors and no checked files — "Skipped — N files skipped"), Stopped (`■` by hand / `◷` by deadline, with "N of M settled"), Failed (`✕`, the scan crashed or the writer died without a terminal status).
```

While the scan is `running`, show the sentence "N of M settled" instead of a percent. Skips
(`⊘`) do not spoil the outcome. Old scans with empty coverage MUST get just "Completed", with
no claims about tools. Lists MUST use coverage when present and raw status otherwise.

#### Scenario: A failed AGW does not paint the scan green

- GIVEN a scan `completed`, `oss` 26/26, `agw` with 26 `agw-auth` errors
- WHEN the scan details are open
- THEN the header and badge show "▲ Completed with errors" with the revoked-access
  reason, not "✓ Completed".

#### Scenario: Current partial coverage cannot claim completion

- GIVEN a completed current scan with two selected streams and two files
- WHEN only one stream has a coverage entry and it checked both files
- THEN the outcome is "Completed with errors" and names the other stream and its missing coverage.

#### Scenario: Old scans without coverage say nothing about tools

- GIVEN a finished scan with empty `coverage`
- WHEN the scan details are open
- THEN the outcome is "✓ Completed" with no tool or file count.

### Requirement: Registered jobs finish when preparation fails

A registered local job SHALL send subscribers a terminal `done` with status `failed` when resume preparation fails, and release the central lease.

#### Scenario: A subscription during preflight

- **WHEN** a subscriber attached to a resume and the preflight ended in an error
- **THEN** the subscriber gets done and does not sit on a keep-alive

### Requirement: The background chain stops on shutdown

Every link of finish-skipped SHALL check the manager's shared lifecycle. Once shutdown starts, the chain SHALL NOT create new jobs, even if the previous stream already computed a successful result and awaits cleanup.

#### Scenario: Shutdown during cleanup

- **WHEN** a successful first link awaits cleanup and the manager starts shutdown
- **THEN** the second link does not start and its skipped flag is kept

### Requirement: Stop state belongs to the current job

The client MUST clear a successful Stop and any errors of the previous job when a new job starts on the same scan. A late Stop failure of the previous job MUST NOT replace the new job's state; the double-request guard applies within the current job.

#### Scenario: A new job after Stop

- **WHEN** the previous job's Stop was sent successfully and the operator starts a catch-up run or a gate retry
- **THEN** the new job has an enabled Stop and an independent request state

### Requirement: Each scan's client progress has its own lifecycle

A consumer of useScanProgress MUST, on a scanId change, immediately get empty progress,
an empty phase log and ETA sample, a null outcome, and the new scan's initial SSE mode.
Closed subscriptions and answers from cancelled polls MUST NOT change the new
scan's state. A new SSE error MUST start polling regardless of the previous scan's outcome.
The existing completion and active-catch-up rules MUST stay.

#### Scenario: A busy slot passes to the next scan

- GIVEN scan A reported progress and done
- WHEN the consumer switches to B without unmounting and B's SSE fails
- THEN A's percentage is not shown for B, and the poll reads B and publishes its progress.

#### Scenario: A late answer from the previous scan

- GIVEN the consumer switched from A to B
- WHEN a closed subscription of A or a cancelled poll of A delivers a result
- THEN B's state stays independent of A.

### Requirement: Ownership of progress events

The client reducer MUST accept SSE and poll results only for the current scanId, including the window before the previous passive effect cleans up.

#### Scenario: An event before cleanup

- **WHEN** the new scan is already committed and a callback of the previous subscription arrives before its cleanup
- **THEN** the percentage, outcome, and mode of the new scan stay independent

### Requirement: Live progress announcements keep coming

The single live area of the scan feed MUST publish the latest ordinary progress
after the 10 s throttle, even when the candidate changes more than once a second.
A tool state change MUST be announced after commit without waiting for the ordinary
throttle; a re-render without a state change MUST NOT bypass the throttle.
External notes MUST be announced once when they change and MUST NOT repeat
after later progress.

#### Scenario: A fast progress stream

- GIVEN a live scan updates a counter every 500 ms
- WHEN 10 s have passed since the last ordinary announcement
- THEN the live area publishes the current counter and periodic updates continue.

#### Scenario: Urgency survives the commit

- GIVEN the last ordinary announcement ran less than 10 s ago
- WHEN a tool moves to stalled or failed
- THEN the live area announces the new state at once; later ordinary progress
  without a state change waits for the 10 s throttle.

### Requirement: Recover from a failed job refresh

The dashboard SHALL keep the last active job visible and retry a failed
background read. A failure on the first read SHALL remain visible.

#### Scenario: The server recovers

- GIVEN a job is active
- WHEN a poll fails and the next succeeds
- THEN the page shows the updated job and continues polling until it finishes.
