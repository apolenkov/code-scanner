# 0016. Dashboard directory browser and new-scan queue

- Status: accepted
- Date: 2026-10-05
- Superseded: —

## Context

Picking a project in the dashboard needs a directory listing, but the local
HTTP API must not become a tool for reading the filesystem at will. Launching
several projects must keep one active scan and the shared `run_lock` lease
that separate CLI processes also use.

The `files` results do not hold not-yet-processed paths. Re-listing the
current working tree does not restore a scan's original set: it is already
frozen in `scan_manifest` per ADR 0006.

## Decision

### The directory browser

`GET /api/fs` works under the shared Host, Origin and token control of the
`ui` server listening on `127.0.0.1` only; without a token (`--no-auth`) the
route answers 403 `auth-required`, like finding-context reads. The home
directory from `os.homedir()` is passed as a dependency; the application
layer does not read the environment.

The trust root is the canonical home directory. The `realpath` of the
requested path and of every entry is checked, respecting path-component
boundaries. Escaping the root in the requested path — including via `..`,
encoded traversal or a symbolic link — is rejected with `403 outside-home`. A listing
entry whose canonical path is external is silently skipped: the listing
succeeds without that entry.

Only directories are listed, sorted by name: name, path and a flag for
whether `.git` exists as a file or directory. Git is not run for this flag.
File contents, sizes, permissions and modification times are not returned.
The limit is 2000 entries; truncation is marked by `truncated`. For the home
directory `parent` is `null`.

Hidden names are available only with `hidden=1`. The `.ssh`, `.gnupg`, `.aws`
and `.code-scanner` directories are always excluded, including links to them;
requesting such a directory or its contents directly is rejected. A name check
does not replace the canonical-path check.

### The frozen file list

`GET /api/scans/:id/planned` reads only `scan_manifest`. The response limit
is 50 000 paths with a `truncated` flag. An unknown scan gives `404`; with
`manifest_complete=0` an empty list is returned without reconstruction from
results or the working tree. A correct, complete, empty manifest also returns
empty. The API never opens file contents.

### The queue

The queue persists in the central private SQLite (`queued_scans`, schema v11)
and holds up to 20 pending tickets across all UI processes. FIFO follows the
insertion sequence. Only allowed enqueue parameters, no config/environment
values and no findings. Until the actual start, no scan row exists; a
terminal ticket clears its parameters and stays in the previous bounded 100-entry
registry.

The shared run_lock serves as the claim without a second lease. Creating
scans/scan_runs atomically moves the ticket to started. A successful cancel
while queued prevents creation; after started, errors and stops belong to the
scan. Recovery weighs the existing scan first, then the live lease, then a
parameter error, a passed deadline or a vanished target. A stale claim before
creation allows retrying preparation with the same ID; an existing scan is not
retried automatically. Without deadlineAt a ticket never expires by an
arbitrary TTL.

A free slot keeps `201 {id}`. A busy slot turns a new-scan request into a
ticket with `202 {ticketId, queued: true, position}`; a full queue gives
`409 queue-full`. Resume and top-up run on a busy slot still give
`409 scan-already-running` with a clear message.

Input parsing happens when the request arrives. The target check and the
path, Git and tool preflight run at the actual start: filesystem state may
have changed while waiting. A ticket moves from `queued` to `started` with a
`scanId`, or to `cancelled` or `failed` with a safe code and error message.

Reading the queue and a ticket uses GET; cancel is
`POST /api/queue/:ticketId/cancel`, for state `queued` only. Adding DELETE is
not required: the GET/HEAD/POST method restriction is kept. Cancelling an
already-started ticket gives `409 not-queued`; stopping a scan stays a
separate operation.

The manager polls the shared lease every 2 seconds and launches the next
ticket once it frees, including when an external CLI scan finishes. A busy
lease leaves tickets pending. Timers do not hold the process; `shutdown()`
stops local timers and keeps pending tickets for the next UI.

### Project identity

CLI and UI save `target_dir` via `realpath`. The client groups history by
this path; no separate server-side `/api/projects` is added. Migrating old
history paths is not part of this decision.

## Alternatives

- A separate JSON file: needs a second permission policy and locking; the
  central SQLite already provides both.
- A separate queue lease: duplicates the heartbeat and adds a mismatch window
  with run_lock.
- Returning `409` for every new scan: gives no way to line up project runs.
- Putting resume and top-up runs in the queue: grows the state count and needs
  extra reconciliation rules for the historical scan.
- Enumerating the whole filesystem or running Git for the repository flag:
  widens access and work performed for no need.
- Reading `git ls-files` for `planned`: swaps the original set for the current
  state and violates ADR 0006.

## Consequences

Pending tickets survive a restart and are visible to all UI processes; the
shared lease guarantees a single active run. Migration v11 does not support
rolling back to an old v10 binary. A preflight may reject a ticket long after
it was enqueued — the client reads its state and error.

The home-directory limits concern the directory browser; they do not replace
the separate scan-target check. Names and paths stay sensitive data, reachable
only through the protected local API. The response limits mean `truncated`
must be accounted for in the display. Cancelling before the atomic scan
creation gives cancelled and starts nothing. After creation the ticket is
already started, cancel gives 409; stopping the scan is a separate operation.

The 2026-10-11 amendment replaces the original in-memory limitation. The UI
also
passes both cache-adapter warnings to stderr and to scan details: the boolean
cachePermissionsWarning only, fixed text without a path or the source error. A
marker-save failure does not turn a non-fatal chmod into a failure; a stale
writer stays fenced.
