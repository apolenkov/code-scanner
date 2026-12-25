# 0015. Live progress snapshot in `scans.progress_json` (schema v9)

- Status: accepted
- Date: 2026-10-04
- Superseded: 0028 (partially: bringing old schemas up by migrations)

## Context

A scan started from the CLI shows in the dashboard only as a `done`/`total`
pair: history stored no per-stream coverage, so `perStream` in a foreign
run's progress is empty, and the time of a stream's last movement does not
exist at all. The interface can neither show per-stream coverage (`agw`,
`pi`, `oss` and user streams) nor tell "the stream is working" apart from
"the stream hung". A scan started from `ui` itself gets counters from the run
manager's memory — that behavior is kept and must not degrade.

The live-indicator requirements (ETA over a measurement window, a "no
movement" label, the "Problem spots" and "Tree" sections) were specified by
the `2026-10-04-dashboard-run-visibility` delta and implemented by the UI in
the
same branch. Only storing and delivering the snapshot is decided here.

## Decision

- **Schema v9.** A new nullable column `scans.progress_json TEXT` with the
  V9 migration (`ALTER TABLE`, old rows — `NULL`). Content —
  `{"perStream": {<stream>: {checked, skipped, errors}}, "streamActivity":
{<stream>: <epoch ms>}}`. The snapshot holds only stream keys and numbers:
  paths, excerpts and free text are never stored there (the minimization
  invariant). A `NULL` row reads as "no snapshot"; unknown top-level keys are
  ignored (a newer process may have written the snapshot), while damaged JSON
  or a wrong value type is a read error, like for the other JSON columns.
- **Writing.** `updateProgress` writes the whole `progress_json` in the same
  owner-checked `UPDATE` — no `json_patch`. The writer keeps each stream's
  previous triple in the session closure and stamps
  `streamActivity[<stream>] = Date.now()` only when the triple changes as a
  whole: a `skipped → checked` rebalance at an unchanged total is movement
  too. The first observation records the base without a stamp: a stream with
  no movement gets no record. The writers do not share clocks — `Date.now()`
  is used, as in `finish`. The pure function `nextStreamActivity` lives in
  `apps/cli` (`stream-activity.ts`) and is used both in `CentralRun.onProgress`
  and in the run under `RunManager` (`progressForwarder`/`progressDto`), so
  the stamps in the history snapshot and in the in-memory DTO are set by
  different clocks (`Date.now()` in `CentralRun.onProgress`, `input.now()`
  under `RunManager`) and may differ by milliseconds. `reopenScan` clears
  `progress_json` (sets it to `NULL`): a resumed run starts from a clean
  snapshot. The report's
  `findings.db` is written by the path without a snapshot
  (`progress_json = NULL`): the local `openRunHistory` path updates counters
  only, the snapshot lives only in the central history.
- **Reading a foreign run.** Observation without a local owner
  (`historyProgress`, the `subscribeToForeignRun` subscription, SSE polling
  without `runManager` via `countersEvent`) builds the DTO from
  `ScanRecord.progress` through the shared parse (`scanProgressDto`), not a
  second parser. The dedup key (`progressChangeKey`) compares `done`, `total`,
  `perStream`, `streamActivity` and `phase`, ignoring the `at` stamp. With no
  record, behavior is as before (empty `perStream`). A run under the local
  manager serves full progress from memory without degradation.
- **Contract.** Optional `ProgressDto.streamActivity` on the server and in the
  dashboard client, plus a "key string → number value" check in the guard.
  The "no movement" threshold (120 s), the ETA window (~60 s) and section
  rendering are client decisions; the server stores stamps only.
- **Compatibility.** A v7 database stays in the upgrade window and is brought
  to v9 by migrations without losing rows (v7 never shipped, no user data on
  it — cheap behavior preservation instead of declaring it unsupported). The
  report's portable `findings.db` carries the same v9 schema (table schemas
  copied from the snapshot).

## Alternatives

- **A separate per-stream progress table.** Rejected: the snapshot is one per
  scan and is written in the same `UPDATE` as the counters — no joins, no
  rows out of step, no new indexes.
- **Partial update via `json_patch`.** Rejected: the snapshot is small and
  written whole; a patch would complicate ownership and cross-process races.
- **The "no movement" threshold on the server.** Rejected: the threshold is
  the dashboard client's decision (another branch), the server keeps
  timestamps only.
- **Declare v7 unsupported.** Rejected: v7 is unreleased, the "newer than v6"
  window covers it for free; a compatibility break buys nothing.
- **A second snapshot parser for SSE.** Rejected: one string parse and one
  dedup key for both observation paths.

## Consequences

- Old writers leave `progress_json = NULL` — the dashboard behaves as before
  (empty `perStream`, no stamps).
- No paths, excerpts or secrets enter history — counters and stamps only; the
  invariant is recorded in `docs/architecture/architecture.md`.
- The client requirements (ETA hidden at zero rate, insufficient samples and
  `done >= total`; "no movement" only while `running` with a stamp older than
  120 s; "Problem spots" only on errors; "Tree" in a native `<details>`) were
  implemented by the UI in the same branch; the server side does not get
  ahead of them.
- A resumed run does not inherit stale movement stamps.
