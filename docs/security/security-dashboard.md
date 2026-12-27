# Dashboard security: directories, queue, gates

The details behind the [SECURITY.md](../../SECURITY.md) policy for managing scans from
`ui`.

## The directory browser and the queue in `ui`

`GET /api/fs` is limited to the user's canonical home directory and, like finding
context reads, answers 403 `auth-required` when the server runs without a token
(`--no-auth`). The server checks the `realpath` of the requested directory and of every
listed entry, matching path component boundaries. A requested path outside the root —
through `..`, an encoded path or a symbolic link — is rejected with `403 outside-home`;
an external enumeration entry is silently skipped and never reaches the response.
Hidden directories are available only with `hidden=1`, and `.ssh`, `.gnupg`, `.aws` and
`.code-scanner` are always excluded, including canonical link targets and direct
requests to them.

The API returns only names, paths and the `.git` presence flag — no content,
permissions, sizes or modification times. Git is not run for this check. The response is
capped at 2,000 directories. The home directory is injected as a dependency from
`os.homedir()`; the application layer never reads `process.env`. `planned` returns at
most 50,000 paths from the saved `scan_manifest` without reading the current working
tree. Both APIs and the queue routes pass the shared Host, Origin and token control;
the server listens on `127.0.0.1` only.

The queue of new scans persists in the central SQLite (`queued_scans`, since schema
version v11): up to 20 waiting tickets across all UI processes. The history directory
has mode 0700, SQLite and the sidecars 0600. Before the actual start no scan row exists.
Only ticketId, order and enqueue time, targetDir, streams, ossTools, deadlineAt,
acknowledgeDrift and reveal are kept; config, environment, keys, URLs, findings and file
content are never serialized. Paths stay sensitive metadata. After start, cancel or
error the parameters are deleted, and short ticket results are bounded by a shared
registry of 100 entries. A portable scan export does not copy queue rows.

The shared `run_lock` lease atomically claims the FIFO head and keeps one active scan,
including a separate CLI. Scan creation and the ticket's move to started happen in one
transaction. A successful queued cancel prevents creation; after started, stopping
belongs to the scan. Preparation rechecks the target, Git and the tools; ticket errors
carry fixed safe reasons. Shutdown keeps waiting tickets and stops local timers.

On recovery, an existing scan is weighed first, then a live lease, then an expired
deadlineAt, corrupted parameters or a vanished target. Such tickets become failed
without raw messages. Without a deadline there is no arbitrary expiry. A dead owner
before scan creation allows re-preparation under the same scanId once the lease is
stale; a scan that already exists is never restarted automatically and stays in its
interrupted/resume mode.

On EPERM/EACCES from the cache directory's chmod, the UI prints a fixed warning to
stderr and in the scan details: check the directory permissions. It does not promise
privacy for all existing files or for a foreign directory's content. The history stores
only the boolean cachePermissionsWarning, without a path, errno or the original
message; a verified marker survives finish/resume. Writing the warning never turns a
non-fatal chmod into a scan error; a process that lost its lease writes no diagnostic.

The decision and its limits are fixed in
[ADR 0016](../adr/0016-dashboard-fs-browser-and-scan-queue.md).

## Gate control in `ui`

The routes `POST /api/scans/:id/streams/:stream/skip`,
`POST /api/scans/:id/streams/:stream/retry` and `POST /api/scans/:id/finish-skipped`
pass the shared Host, Origin and token control like every other mutation; the server
listens on `127.0.0.1` only. The `:stream` segment accepts only a token shaped
`^[A-Za-z0-9_-]+$` (the format of stream and custom detector identifiers); the operation
itself checks that the stream belongs to the scan (`422 invalid-request` for a foreign
stream). Error messages name only stream identifiers — no paths, values or secrets.

The skipped-stream registry `scans.stream_state_json` (since schema version v10) stores
only stream keys: no paths, no excerpts, no free text. The environment variable
`CODE_SCANNER_RETRY_ATTEMPTS` is read only by the composition root (`apps/cli` when
creating the RunManager); the application layer (the run core) gets a ready attempt
count and sees no environment. Retry pauses go through injected timers (`setTimer`), and
retries create no new process-level timers.

A skip interrupts only its own stream with a separate `AbortSignal`; the other streams
run to the end and their admission-window slots are freed. The finish pass reuses the
add-stream path in retry mode: it writes findings and `groups_done` only for its own
stream, leaves `request_json` unchanged, and never touches the `progress_json` snapshot
(the finish pass's progress is visible only live through the job). A regular resume does
not start a skipped stream.

The decision and its limits are fixed in [ADR 0017](../adr/0017-gate-control.md).

## Stream availability check in the dashboard

`GET /api/streams?check=1[&fresh=1]` — the same authorized route under the shared guard
as all of `/api`, and with a required `X-Codescan-Request: 1` header: under `--no-auth`
a simple cross-site GET carries no Origin, and without the header it would start the
probes and an AGW call with the user's key. The guard and the router read the path
with one function. The response is `{options}` with live
`preflight`/`toolPreflight` verdicts (`state` ok/unavailable/unknown + one human
sentence + `checkedAt`). Streams are checked in parallel under a shared ~20 s ceiling,
at most one check in flight, the result is cached for 5 minutes in process memory, and
`fresh=1` bypasses the cache. AGW is checked by one minimal authorized call through the
existing client (the "ping" text — the key and user id go only to the AGW production
host, the same place the scan itself sends them); Pi is probed only locally, without
network (the binary, the key, the profile files; the model host is not checked), and
without a cheap live call the verdict is an honest `unknown`. The reason names only
variable names and the endpoint origin; key and token values, full URLs and paths
outside `piProfileDir` are never revealed — not in the response, logs or messages. The
Git check is not part of it (the start gate `target-not-git` owns that); custom
detectors do not reach the dashboard. Child processes — `spawn` without a shell, an env
allowlist, timeout→SIGKILL. What counts as a vulnerability: a secret or token value, a
full URL or a path outside `piProfileDir` in a reason, response or log; bypassing the
guard; caching between processes; file content in the response; more than one check in
flight (checks of different streams run in parallel, but a repeat request joins the
current one).
