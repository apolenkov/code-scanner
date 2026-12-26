# Dashboard and scan management

Part of the [architecture](architecture.md).

After installing dependencies and building from the repository root, run:

```bash
pnpm install
pnpm build
pnpm cli ui
```

The `ui` command brings up a local surface on `127.0.0.1:7070` and reads the
central history. Readable: the scan list, details, files, findings and SSE
progress; catalog selection, grouping and filters are reflected in the URL.
The line-context flow: dashboard → `GET /api/scans/:id/context` →
`git cat-file blob` of the scan's commit; lines are not stored and live only
in the `Cache-Control: no-store` response. Both catalogs show clear signal
kinds, provenance, excerpt hidden state and expandable details; sorting is
stable by severity, path and source. `serve <report-dir>` still only opens a
static report and does not manage scans.

The directory browser tells a pending listing apart from a full failure: an
error keeps cancel available and forbids selecting an unconfirmed path. After
navigating from a focused list, focus returns to the new listing, to the empty
list (with Backspace to go up), or to Cancel on failure; arriving data does not
interrupt work in a retained control.

The dashboard's desired working loop:

1. **Start** — pick a directory, streams, OSS tools and an optional deadline.
   The scan writes partial results and progress to the central history.
2. **Stop and resume** — a manual stop or the deadline keep completed groups.
   Resume uses the original file list. For a name-aware detector, the scanner
   also compares the group's paths against the same SHA. If the group's
   composition changed, the scanner re-checks it. If the operator stopped a
   Pi top-up run, the history keeps the binary-file skips already known. A
   read error in the next run without Pi keeps the earlier Pi check's result.
   The fingerprint includes the normalization contract version: this release
   emits `request/v3` and refuses to resume an old `request/v1` before
   reading stored results. This is a safe refusal without automatic
   re-verification or history change; a re-check needs a new scan. For the
   on-disk cache, `finding-normalization/v2` and envelope v4 apply; v1/v2/v3
   entries become misses, and new empty v4 results remain a valid clean-file
   confirmation.
3. **Stream top-up run** — pick a stream that was missing; for OSS, `fio` and
   `gitleaks` are picked separately. Launch conditions are checked against the
   detector-settings fingerprint.
4. **Stream checks** — scan details show the server-side `gates` feeds
   (`running`/`ok`/`errors`/`skipped`/`awaiting-finish`/`retrying`): Skip
   aborts a hung stream on the fly, Retry finishes its tails, Finish skipped
   follows each run in sequence. History and Projects look up ambiguous
   coverage to identify skipped streams. An empty inspector only confirms a
   clean result when the file row confirms every selected check.
5. **Export** — assemble a portable report directory from one scan's history,
   including `findings.db` and the viewer. Verified `usage.piAttempts` are
   kept in both summaries; arbitrary fields from the source JSON are dropped.

For an active top-up or retry, the live panel uses the job lifecycle until the
`done` event, even if the stored scan is already terminal. `stalled` applies
only to streams with active tails: `ok`, `skipped`, `awaiting-finish` checks
and fully accounted results on a server without checks do not become stalled
from the age of the last result. Tools, checks and live-area notices share one
bound.

A top-up run must always rely on the manifest of the original tracked set
(paths and Git mode) saved at first launch. Before launching, the scanner
compares HEAD, the path list and contents; any divergence requires explicit
confirmation. Confirming allows continuing on the old manifest but adds no new
files. For records without a manifest the operation is rejected. This prevents
a silent change of the audit scope.

Stream verification when the New scan form opens is live, not local: the form
immediately requests `GET /api/streams?check=1`, the server checks streams in
parallel, the result is cached for 5 minutes, and `fresh=1` (`Re-check`)
bypasses the cache. AGW is pinged once, authorized, through the existing
client; Pi without a cheap live call honestly returns `unknown`; oss is
checked per tool.

```mermaid
flowchart LR
    form[New scan opens] --> api[GET /api/streams?check=1]
    api --> agw[agw: one authed call]
    api --> pi[pi: program+profile+host,
      no live call — unknown]
    api --> oss[oss: gitleaks+fio per tool]
    agw --> verdicts[ok / unavailable / unknown +
      reason + checkedAt, 5-min cache]
    pi --> verdicts
    oss --> verdicts
    verdicts --> ui[status lines +
      honest Start]
```

Scan states come from `HISTORY_SCAN_STATUSES`:

```mermaid
stateDiagram-v2
    [*] --> running
    running --> completed: scan finished
    running --> stopped_manual: manual stop
    running --> stopped_deadline: deadline
    running --> failed: run error
    stopped_manual --> running: resume
    stopped_deadline --> running: resume
    failed --> running: resume
    completed --> [*]
    state "stopped-manual" as stopped_manual
    state "stopped-deadline" as stopped_deadline
```

Resume returns the scan to `running` (`reopenScan`); the unfinished launch in
`scan_runs` is closed as `failed` with code `owner-lease-stale`.
`interrupted` is not a status but a `running` without a live `run_lock` lease:
it went stale (silence longer than 45 s, `DEFAULT_LOCK_STALE_MS`) or is absent
altogether, as after a killed process. The dashboard shows a badge and offers
Resume; a run error is written by the process itself, so `failed` is not a
consequence of death. Per-file stream state: `checked` | `skipped` | `error`;
a path's state for `pi`: `checked` | `not-selected` | `error` |
`technical-skip`.
