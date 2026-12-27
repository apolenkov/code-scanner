# dashboard-history-queue Specification

## Purpose

This spec covers the durable queue of new scans and the busy slot. Split out of
`dashboard-history`; the shared rules for this area live there.

## Requirements

### Requirement: A scan start on a busy slot answers with a queue ticket

`POST /api/scans` MUST return `201 {id}` when the slot is free, or
`202 {ticketId, queued: true, position}` when the start hits
`scan-already-running`. Only one scan runs at a time. Resume and a stream
follow-up on a busy slot MUST keep HTTP `409` with code `scan-already-running`
and a clear message; they MUST NOT enter the queue. Waiting tickets are not
history scans.

#### Scenario: A new scan on a busy slot

- GIVEN one scan is running and the queue is not full
- WHEN a valid new-scan request arrives
- THEN the server returns `202` with a ticket and a position, without creating a scan row.

#### Scenario: A continuation never queues

- GIVEN the execution slot is busy
- WHEN a resume or a stream follow-up is requested
- THEN the server returns `409 scan-already-running`; the queue does not change.

### Requirement: A durable queue of new scans

The queue MUST serve only new scans in FIFO order, live in the central private
SQLite, and hold at most 20 waiting tickets. A further request against a full queue MUST
return `409 queue-full`. Enqueuing MUST NOT create scan rows; the parameters MUST
be kept in queued_scans. A restart MUST restore the same ticketIds, times, and FIFO order.

#### Scenario: The target vanished while waiting

- GIVEN a ticket is queued and its directory is then deleted
- WHEN the queue attempts the actual start
- THEN the ticket becomes `failed` with a validation error; no scan starts.

#### Scenario: A full queue and shutdown

- GIVEN an active scan and 20 waiting tickets
- WHEN one more request arrives and then `shutdown()` is called
- THEN the request gets `409 queue-full`; waiting tickets are kept, local timers
  do not hold the process open, and queued scans do not start.

The store MUST keep only the allowed enqueue parameters, with no environment values, config, findings, or contents. The directory MUST have mode 0700, SQLite and its sidecars 0600. At most 20 waiting tickets and 100 total registry records; terminal records MUST clear their parameters. The sequence MUST keep FIFO when timestamps tie.

Claiming the head MUST use the shared run_lock and a transaction. The move to started MUST happen atomically with creating scans/scan_runs; after that, an error belongs to the scan. A successful cancel of a queued ticket MUST prevent creation and start; cancelling a started ticket MUST return 409. Preparation that ends in an error before the scan is created MUST persist failed under the current owner before releasing the lease; shutdown MUST keep the ticket queued.

Recovery MUST first, under the transaction lock, link an existing scan row to started, then keep the ticket of a live owner, and only then apply parameter errors, deadlineAt <= now, and a missing target. After a stale claim without a scan row, preparation MUST repeat with the same scanId; after the scan row exists, it MUST NOT start again. A ticket without a deadline MUST NOT expire under some arbitrary TTL. The initial poll MUST start without a new submit.

#### Scenario: Restart keeps FIFO

- GIVEN two tickets await someone else's lease
- WHEN the UI closes and restarts on the same SQLite
- THEN ticketId, enqueuedAt, and the order are unchanged; after the lease frees, each scan is created once.

#### Scenario: Two UIs and a cancel during preparation

- GIVEN two UIs read one SQLite and one ticket is being prepared
- WHEN the second UI successfully cancels the ticket before the scan row exists
- THEN no scans row is created, both UIs see cancelled; a second cancel returns 409.

#### Scenario: An expired or broken request

- GIVEN a pending ticket without a live owner has a past deadline, an unavailable target, or broken parameters
- WHEN recovery runs
- THEN the ticket becomes failed with a fixed safe reason, its parameters are cleared, and the next ticket is served.

### Requirement: The GET /api/queue route

`GET /api/queue` MUST return `{items: [{ticketId, targetDir, repoName, position, enqueuedAt}],
active}`, where `active` is `{scanId, targetDir, repoName}` or `null`. `GET
/api/queue/:ticketId` MUST return `{state: "queued"|"started"|"cancelled"|"failed", position?,
scanId?, error?}`; a ticket error carries `{code, message}`. The position refers to a waiting
ticket; a successful start keeps `scanId`.

#### Scenario: Two requests start one after another

- GIVEN the slot is free
- WHEN two new-scan requests arrive back to back
- THEN the first gets `201 {id}`, the second `202` with a ticket;
  after the first finishes, the second moves to `started` on its own
  and gets its own `scanId`.

#### Scenario: Recovery after a crash

- GIVEN the process died after the claim
- WHEN the lease goes stale
- THEN without a scans row, preparation repeats with the same ID; with a scans row, the ticket becomes started without a new scan, even if the deadline has passed.

### Requirement: Cancelling a queue ticket

`POST /api/queue/:ticketId/cancel` MUST return `200 {}` only for a `queued` ticket,
moving it to `cancelled`; otherwise it returns `409 not-queued`. The routes MUST honor the shared
access control and the existing GET/HEAD/POST method limit; DELETE is not added. Input MUST
go through the same `parseStartScanRequest` as an immediate start. The target check
`assertScanTarget` and the pre-flight checks of the path, Git, and tools MUST run at the
actual start from the queue.

#### Scenario: Cancelling a waiting ticket

- GIVEN a ticket is waiting in the queue
- WHEN the client calls the cancel route
- THEN the ticket becomes `cancelled`, never starts, and the positions of the
  following tickets are recomputed; a second cancel returns `409 not-queued`.

### Requirement: A ticket start error

A start error MUST move the ticket to `failed` with a safe code and message; the next ticket
keeps waiting or starts. The queue MUST wait for the shared `run_lock` to free, including
a CLI process's lease, polling it once every 2 seconds. A busy slot is not a ticket error. After
the slot frees, the next ticket MUST start on its own.

#### Scenario: The slot is held by another process

- GIVEN a CLI scan holds the shared `run_lock` lease
- WHEN a new scan is queued in the `ui`
- THEN the ticket stays `queued` until the lease frees and starts
  on its own after the next poll.

### Requirement: The queue survives shutdown

`shutdown()` MUST keep waiting tickets and stop local timers; timers MUST NOT
hold the process open or block the stop.

#### Scenario: Stopping the dashboard keeps waiting tickets

- GIVEN the dashboard queue holds a waiting scan
- WHEN the dashboard stops
- THEN the ticket stays queued, the queue timer stops, and the stop waits for
  the lease to free.

### Requirement: A queue ticket in the launch flow

A `queued` answer MUST keep the form in place and show a "Queued · position N"
card with `aria-live="polite"`; the `queueTicket` poll MUST run every 3 seconds
and stop on unmount. A `started` state MUST navigate to `?scan=<scanId>`;
`failed` MUST show a `role="alert"` with the ticket message and restore the form;
`cancelled` MUST restore the form. Cancel MUST need no confirmation, and "Undo"
MUST work for 8 seconds by resending the same request.

#### Scenario: A second scan on a busy slot

- GIVEN the slot is busy and the form was submitted
- WHEN the server answers with a ticket
- THEN a waiting card with the position is visible, and once the ticket starts,
  the new scan's details open.

### Requirement: Queue in Projects and a busy-slot chip in the header

The "Queue" block in Projects MUST show the active scan as a link and waiting tickets with
positions and cancel, and an empty queue MUST say "Nothing queued". A project card holding a
ticket MUST carry a "queued" indicator; the start button MUST be labeled "Scan now" when the
slot is free and "Queue scan" when it is busy.

#### Scenario: Reopening with a live ticket

- GIVEN the page was closed and a ticket stayed in the queue
- WHEN Projects opens
- THEN the queue block shows the ticket and its project card shows
  the waiting indicator.

### Requirement: Projects queue refreshes while open

The Projects queue MUST refresh every 10 seconds after a settled read without overlapping scheduled requests. The refresh MUST stop on unmount; the project cards MUST reflect the refreshed queue.

#### Scenario: A waiting ticket starts while Projects remains open

- **GIVEN** Projects shows a waiting ticket and the operator stays on the page
- **WHEN** the next queue read no longer contains that ticket
- **THEN** its waiting row and Cancel control disappear without a page reload.

#### Scenario: One failed queue poll

- GIVEN Projects shows an active scan and a waiting ticket
- WHEN a refresh fails
- THEN the last active scan, tickets and Cancel controls MUST stay visible with an alert
- AND the next successful read MUST replace the snapshot and clear the alert.

### Requirement: A queue chip in the dashboard header

The header chip MUST look like `● sample-app 43% · 2 queued` and link to the active scan, its
progress MUST come from the active scan's SSE, the queue poll MUST run every 10 seconds with one
request in flight, and at 360 px width only `● 43%` MUST remain. A free slot MUST show no chip;
the chip MUST NOT have its own live area.

#### Scenario: The header chip shows the running scan and the queue

- WHEN a scan is running and two more wait in the queue
- THEN the header shows a link like `● sample-app 43% · 2 queued`, on a narrow screen only
  `● 43%`; when the slot is free, there is no chip.

### Requirement: A visible queue-cancel error

The client MUST show a queue-cancel error in an accessible alert next to the still-queued card and keep Cancel for another attempt. A new attempt MUST clear the previous error; not-queued keeps the current start-race behavior.

#### Scenario: A failed cancel

- **WHEN** cancelQueued ends in a transport error while a queued card is active
- **THEN** the operator sees the message and can cancel the queue again
