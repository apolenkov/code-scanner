# code-scanner — architecture

A document for reviewers: layers, contracts, data flows and extension
points. Terms and invariants match the specs in `openspec/specs/`.

## Purpose

The scanner checks a **git-tracked codebase** for trade secrets and sensitive
corporate information: person names, internal domains (including domains from
`NO_PROXY`), secrets/tokens, confidentiality markers, AGW entities.
Boundary: only the current tracked state is checked (`git ls-files`); commit
history is not scanned — it is covered separately (`gitleaks git` outside the
tool). The result is a findings catalog (`findings.json`, `summary.json`,
`remediation-plan.md`, `fix-request.md`, single-file `index.html`,
`findings.sarif`, sqlite snapshot `findings.db`) with masked excerpts by
default (`--reveal` is opt-in).

The `packages/detectors` package reaches the core through `core/src/index.ts`.
ESLint forbids bypassing the facade with relative imports across the whole
package, including shared helpers, tests and scripts. Imports from `apps` are
forbidden; the boundaries between streams keep applying independently.

## Terms

| Term       | What it is                                                                                                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oss`      | The default local stream: Gitleaks over tracked files plus person-name rules in `worker_threads`. File text never leaves the machine.                                                                                                                                        |
| `agw`, AGW | External stream: the anonymization gateway HTTP API. The address is set by `AGW_BASE_URL`, the keys are `AGW_API_KEY` and `AGW_USER_ID`. Enabled only explicitly.                                                                                                            |
| `pi`       | External stream: a local `pi` process (the `@earendil-works/pi-coding-agent` package) with an isolated profile `packages/detectors/pi-profile` sends a group's text to the model. The provider, key variable and model come from the `pi` section of the trusted `--config`. |
| Laya       | Removed stream (ADR 0009). Old reports and history holding its data still load.                                                                                                                                                                                              |

## Data flow

```
git ls-files -s -z            ← the list of Git-tracked paths
      │                         (symlink/submodule/merge-stages handled)
      ▼
readEntries ── files-sem ──►  FileItem | skipped(reason) | error
      │  decode utf8/cp1251, sha256(decoded), dedup by hash
      │  size/binary/encoding → path-only pseudo-groups
      ▼
scanGroup per dedup group (all groups share one pull queue)
      │
      ├──► agw sem ─► AGW API (chunking, retry, mapping→positions);
      │     small groups without cache and resume are packed by the plan
      │     (scan-pack-plan) into a batch: one scanBatch — one request, then
      │     each member goes the regular group path (cache, history — per file)
      ├──► oss wrk ─► gitleaks over tracked files (1×) + person names in worker_threads
      └──► pi  sem ─► pi CLI per batch of small groups (the default,
            batch mode; fall back with --no-pi-batch) or per file
            (isolated profile, stdin→JSONL);
            stage 2, over all eligible groups
            each group → one DetectorResult per stream; cache flush every 100
            completed groups — chained, no barriers (queues stay full)
            FIO task under AbortSignal.any(run ∪ fioTaskTimeoutMs):
            a hung worker is terminated → oss-fio-timeout, the pool survives
      ▼
normalizeFinding (the ONLY masking and attribution point)
      ▼
fuseFindings (merge by kind+span overlap, union detectors/paths)
      ▼
buildVerdicts + coverage + usage + diagnostics ─► report-writer
```

A normalized finding keeps `detectors` (streams) and known `engines`
(`gitleaks`/`fio` inside `oss`) as separate lists. When matching findings merge, both
lists are joined. The provenance never contains the source text; old
findings without `engines` keep the engine unknown. The cache, the portable
report, SARIF and the SQLite history all preserve this attribution; re-running
`oss` merges engines even when the stable finding ID matches.

The local `oss` stream runs by default (Gitleaks and person names). An
external check plugs in through an adapter: `agw` and `pi` are enabled via
`--streams` or the trusted `--config` file, and your own API through an
HTTP detector in `customDetectors`. The core (`@codescan/core`) sees adapters
only through the `Detector` port and never imports the package that holds
their code; the application root (`apps/cli`) assembles the chosen adapters.
Without an external stream the scanner writes "external check disabled" and
makes no network calls.

## Other architecture sections

- [code-scanner architecture diagrams](architecture-diagrams.md)
- [Dashboard and scan management](dashboard-scan-management.md)
- [Skips, archives and cache](file-handling.md)
- [Layers, the detector contract and extension](layers-and-extension.md)
- [Recall measurements on the recall corpus](../development/recall-measurements.md)
- [Security invariants](../security/security-invariants.md)

## Going out: report and history

```mermaid
erDiagram
    scans ||--o{ files : "contains"
    scans ||--o{ findings : "contains"
    scans ||--o{ groups_done : "contains"
    scans ||--o{ scan_runs : "contains"
    scans ||--o{ scan_manifest : "target snapshot, one row per path"
    scans ||--o{ laya_assessments : "legacy"
    scans ||--o| judgments : "legacy"
    scans |o--o| run_lock : "owner lease"
    queued_scans |o--o| scans : "queue ticket starts the scan"
```

`run_lock` is a single row (`id = 1`): the owner of the live run and its
`heartbeat_at` pulse. The current schema version is `HISTORY_SCHEMA_VERSION =
12`; history refuses to open a database of another version (ADR 0028). A new
database is created by one DDL set. The schema carries `stream_key`/`superseded`
on findings (provenance and supersession), `progress_json` on scans (a live
snapshot: stream keys, counters and an optional `files` — the file count;
rows without `files` still read), `stream_state_json` on scans (the registry
of skipped streams: stream keys only; survives `reopenScan`), the `queued_scans`
table (the dashboard's ticket queue), Pi selection reasons and the gateway
finding kind `agw-entity`. `laya_assessments` and `judgments` are read-only
for previous values (ADR 0009).

- `findings.json` — stable key order, no timestamp.
- `summary.json` — target, ts, exitReason, reveal, configHash, counts,
  per-stream coverage {checked,skipped,errors}, usage, diagnostics; for `pi`,
  the eligible/selected/checked/not-selected/error/
  technical-skipped counters and the number of calls per SHA group. Counters
  count only eligible paths; the CLI report writer and the history export
  reconcile them against path states with one core function.
- `remediation-plan.md` — grouped by kind, checkboxes, ids — no plaintext even
  under --reveal.
- `fix-request.md` — a self-sufficient prompt for a fixing agent: context, a
  masked finding list, steps per kind, a mandatory workflow (diff + checks +
  re-verification). No plaintext even under --reveal.
- `index.html` — the single-file catalog; JSON embedded via function-replacer
  - inline-script escaping.
- `findings.sarif` — SARIF 2.1.0 export (rules per FindingKind, masked
  excerpts always).
- `findings.db` — a SQLite snapshot of the run inside the report-dir via
  `@codescan/history` (incremental on onGroupCompleted; an interrupted run
  stays readable).
- The central SQLite history `~/.code-scanner/history.db` keeps scans across
  runs (schema v12: per-path selection state, `piReviews`, a read-only
  `laya_assessments` table for old databases (ADR 0009), the
  `stream_key`/`superseded` finding provenance, the live progress snapshot
  `progress_json` — stream keys, counters and an optional `files` (the file
  count), no paths and no excerpts, plus the skipped-stream registry
  `stream_state_json` — stream keys only, survives resume) and serves as the
  source for `code-scanner ui`. A `--reveal` scan is stored with finding
  metadata only; the central DB never receives raw excerpts. A clean
  re-verification by a single OSS tool replaces only that tool's findings.
  Rows of the original scan without a stream key are matched by an unambiguous
  engine; mixed or unknown attribution is kept until a full OSS check.
  Rewriting a finding of the same SHA keeps the group's current paths: a copy
  that joined on resume gets the same finding binding in the summary.
- The dashboard lives in `apps/dashboard`, served by `cli ui` with a loopback
  origin; the API and server are in `apps/cli/src/ui/`.
- The UI queue persists through the `HistoryStore.scanQueue` port in the
  central SQLite. `ui/queue/scan-queue.ts` reads shared tickets; `run_lock`
  claims only the FIFO head; the started transition and scan creation commit
  together. A restart keeps pending IDs and their order; terminal parameters
  are cleared. The safe cache-permissions marker is recorded in the summary and
  shown in the scan details.
- The directory browser `GET /api/fs` is limited to the home directory. The
  `GET /api/scans/:id/planned` listing is read from the frozen
  `scan_manifest`, and projects are grouped client-side by the canonical
  history `target_dir`.
- The new-scan queue persists in the central SQLite: up to 20 pending entries
  across all UI processes, FIFO by sequence, short terminal results capped at
  100 records without parameters. Claiming through the shared run_lock and
  creating the scan are atomic with the ticket transitions; interfaces and
  access control are preserved. Contracts — [ADR 0016](../adr/0016-dashboard-fs-browser-and-scan-queue.md).
