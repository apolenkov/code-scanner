# 0017. Check control: skip, catch-up, auto-retry

- Status: accepted
- Date: 2026-10-05
- Superseded: 0028 (partially: bringing old schemas up by migrations)

## Context

Dashboard stage P3 (design-FINAL, section 5) needs Retry/Skip/Finish skipped
buttons on the stream checks. The server could not do them: a failed stream demanded a
new scan, a hung one — only the global stop. A parallel implementer writes the
UI against a fixed contract; this record is the server only.

## Decision

### What a "failed check" is

File groups for which a stream got no done-key: per-file errors while the scan
status is `completed`. The `groups_done` key is written only on `checked`, so
groups with an error or a skip fall into the catch-up by themselves. The
fail-fast dispatcher (`scan-dispatch.ts`: an internal error aborts the run) is
NOT changed.

### Storing skipped, schema v10

"Skipped" lives in the database: schema v10, nullable column
`scans.stream_state_json TEXT` (`{"skipped": [...]}` — stream keys only, no
paths and no excerpts). `reopenScan` does NOT zero it (unlike `progress_json`):
an ordinary resume keeps the full fingerprint without rebase, and skipped
streams are excluded at the dispatcher and resume-map level until "Finish
skipped" runs. Migration v9→v10; the database upgrade window stays as before
(v7+ upgrades); the portable `findings.db` carries schema v10.

### Auto-retry and the environment variable

After the main pass, groups where a non-skipped stream returned `error` are
retried for that stream only: up to N attempts with a pause of
`2 s × attempt number` (clocks injected via `setTimer`). N is read from
`CODE_SCANNER_RETRY_ATTEMPTS` (default 2, `0` — off, max 5; garbage — default
plus one warning), because `ui` has no `--config`. The composition root reads
the variable (`apps/cli`, `createUiRunManager`), not the application layer. In-process
retries of `pi` and `agw` stay as they were. A bare `code-scanner scan`
(without RunManager) gets no auto-retry: keeping retries under RunManager
only is simpler and safer.

### Catch-up on existing paths

`POST /api/scans/:id/streams/:stream/retry` (one stream; clears the skipped
flag — it doubles as Skip's Undo) and `POST /api/scans/:id/finish-skipped`
(all skipped, chained one job at a time) reuse `ui/add-stream.ts` and
`ui/stream-retry.ts` — there is no third path. The
`stream-present`/`failed` filters are lifted only in these modes; the
fingerprint and `configHash` checks stay; `request_json` does not change. They
work for `completed` and `failed` (for `running` — skip only, otherwise 409);
a busy slot — `409 scan-already-running`. Catch-up writes findings but does
not touch the progress snapshot (`silentProgress`), so other streams'
`progress_json` counters are not zeroed.

### Skipping on the fly

`POST /api/scans/:id/streams/:stream/skip` interrupts that stream only (a
per-stream `AbortSignal`; the shared signal stayed for stopping the scan): the
others run to the end. An interrupted stream does not hold admission-window
slots (checked before the semaphore). The new POST routes go through the
shared guard.

### Checks in the API

`ProgressDto.gates?` and `ApiScanDetail.gates?` are computed by one function
from `files`/`scan_runs`/`stream_state_json`/the live tracker; `skipped` —
skipped and the scan is running, `awaiting-finish` — skipped and the scan
finished, `retrying` — a catch-up is running or tails are waiting for it.
The client type is written by the other implementer; `contract-sync.test.ts`
will reconcile at merge.

## Consequences

- The CLI flag `scan --resume --only` is not built (YAGNI).
- History v10: v9 databases upgrade in place; `reveal` runs and Judge records
  read as before.
