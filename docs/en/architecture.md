# Architecture

Source: the Russian [architecture guide](../architecture/architecture.md) (with its linked
sections) and the requirements
in `openspec/specs/`. This page keeps the shape of the system and the
invariants a reviewer checks.

## Purpose and scope

Code Scanner audits the **Git-tracked files** of a repository for data that must
not leave a team: secrets and tokens, personal data (Russian full names),
internal domains, confidentiality markers and entities an anonymization gateway
reports. It checks the current tracked state (`git ls-files`) and does not scan
commit history: use `gitleaks git` for that.

A run produces a report directory with masked excerpts by default and appends
the scan to a central SQLite history. `--reveal` is an explicit opt-in.

## Data flow

```text
git ls-files -s -z              tracked paths (symlinks, submodules, merge stages handled)
        |
        v
read entries ──► decode utf-8 / cp1251, sha256 of the decoded text, dedupe by hash
        |        oversize, binary and unknown-encoding files become path-only pseudo-groups
        v
scan each deduplicated group, all groups in one pull queue
        |
        ├──► agw   ─► anonymization gateway API (chunking, retry; small groups packed into one request)
        ├──► oss   ─► Gitleaks over the tracked files (once) + full-name rules in worker threads
        └──► pi    ─► pi CLI, second stage, batches of small groups or one file per call
        |
        v
normalizeFinding   the ONLY place that masks and attributes findings
        |
        v
fuseFindings       merge by kind and span overlap, union detectors and paths
        |
        v
verdicts + coverage + usage + diagnostics ─► report writer, history
```

Each group produces one result per stream. The cache is flushed every 100
finished groups in a chain with no barriers, so the queues stay full. A full-name
task runs under an abort signal with a timeout: a hung worker is terminated and
the pool survives.

A normalized finding keeps its stream (`detectors`) and, where known, the
engine inside the stream (`engines`: Gitleaks or the full-name rules). Both
lists merge when findings fuse, and the attribution survives the cache, the
portable report, SARIF and the SQLite history. Provenance never contains source
text.

![System context: the operator, the scanner, the optional external streams and the findings catalog](../images/architecture.png)

## Streams

| Stream | Role                                                                                                                                               | Default |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `oss`  | Gitleaks plus local full-name rules. Offline                                                                                                       | on      |
| `agw`  | Client of an anonymization gateway API                                                                                                             | off     |
| `pi`   | LLM review through the `pi` CLI in an isolated temporary profile. Sees the text of each eligible file and the stage-one findings, and adds its own | off     |
| custom | Detectors from `customDetectors`: a command (text on stdin) or an HTTP service (`{path, text}`)                                                    | off     |

Without an external stream the scanner prints "external check disabled" and does
not touch the network.

The core package never imports the adapters. It sees them through the
`Detector` port, and the composition root in `apps/cli` wires the selected
ones.

## Layers

The boundaries are enforced by ESLint, and a second ESLint pass ignores inline
directives so a suppression comment cannot hide a violation (ADR 0007).

| Layer                 | Contains                                                                                         | Forbidden                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `core/domain`         | Finding, FileItem, SkipReason, severity, sha256                                                  | Imports from outside the domain                                 |
| `core/application`    | Ports (Detector, FileSource, Discovery, CacheStore), orchestration, masking, fusion, aggregation | Node built-ins, `process` and `fetch` globals, sibling packages |
| `core/infrastructure` | Git discovery, file source, encoding, environment domains, config file, cache adapter            |                                                                 |
| `packages/detectors`  | `agw`, `pi`, `oss` and the custom detector adapters                                              | Imports between streams                                         |
| `apps/cli`            | Composition root: flags, configuration, preflight, wiring                                        |                                                                 |
| `packages/report`     | Report writers and templates                                                                     |                                                                 |
| `packages/history`    | SQLite history and the portable `findings.db`                                                    |                                                                 |
| `apps/dashboard`      | React dashboard for the history and the findings catalog                                         |                                                                 |
| `apps/viewer`         | React app compiled into the single-file `index.html` report                                      |                                                                 |
| `packages/e2e`        | End-to-end and live tests, benchmarks, the offline recall gate                                   |                                                                 |

The application layer gets time and the environment as injected dependencies
(for example `ScanDeps.monotonicNow`), so it stays testable and free of
platform calls.

## The detector port

```ts
interface Detector {
  id: DetectorId;
  version: string; // part of the cache key
  piReviewProvenance?: PiReviewProvenance; // trusted identity of the Pi route and model
  scansSkipped?: boolean; // also receives path-only pseudo-groups
  dependsOnPaths?: boolean; // gets every path of identical files; paths join the cache key
  concurrency?: number; // own parallelism limit (custom detectors)
  batching?: DetectorBatching; // optional: pack small groups into one call
  scan(input: DetectorInput): Promise<DetectorResult>;
}
```

An adapter returns one of three results:

- `{status: "ok", findings, diagnostics?, usage?}`
- `{status: "skipped", reason, diagnostics?}` for the detector's own limit, such
  as a file that is too large. It counts as skipped in coverage.
- `{status: "error", code, message?, findings?, usage?}` for a typed error.
  `findings` carry what was found beside the failure (the other `oss` engine):
  they are masked and reported, but the file does not count as checked and
  nothing is cached. The file verdict is `error`: a run without findings exits
  with code 3. Skips leave the exit code alone.

An adapter that throws anyway is turned into a `detector-unhandled` diagnostic
by a guard, and the remaining files are still scanned. A raw finding carries the
kind, the unmasked excerpt, an optional span, a confidence and the detector
version, and **no** id, severity or paths: the pipeline sets those. Masking
happens in `normalizeAll` before anything reaches the cache or a normal report.

## Skips and pseudo-groups

Oversize, binary and unknown-encoding files become pseudo-groups with empty text.
Only detectors that declare `scansSkipped` see them, and Gitleaks checks tracked
files on its own. Symlinks, submodules and missing files get a skipped verdict.
Untracked files never appear. A file that disappears between `stat` and read
(sparse checkout, a race) is classified from the syscall error as `missing`.

## Cache and determinism

The cache key is the sha256 of the content, the detector version and the
configuration hash. For a detector whose result also depends on file names
(`oss` with Gitleaks, which skips some names) the key holds the paths of the
identical files too, so a copy or a rename is checked again. The cache stores normalized, **masked** findings. With
`--reveal` or `cache.enabled: false` the run uses a null store, so wiring cannot
forget it. A failed batch flush does not stop the scan.

Findings and files are ordered by plain string comparison, and a finding id is
the first 16 hex characters of the sha256 of path, kind, line and detector.
Finding ids and their order are therefore stable across runs of the same input
and detector results. Run metadata, such as times and the count of live Pi
calls, still differs.

Pi results are cached only when the model revision and the route fingerprint are
pinned (ADR 0001, 0023), so a silent model change cannot reuse old verdicts.

## Reports and history

| Output                | Notes                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `findings.json`       | Stable key order, no timestamp                                                           |
| `summary.json`        | Target, exit reason, configuration hash, counts, per-stream coverage, usage, diagnostics |
| `remediation-plan.md` | Grouped by kind with checkboxes. Ids only, no plaintext, even with `--reveal`            |
| `fix-request.md`      | A self-contained prompt for a fixing agent. Masked list, steps, required workflow        |
| `index.html`          | Single-file catalog. JSON is embedded with escaping                                      |
| `findings.sarif`      | SARIF 2.1.0 with masked excerpts only                                                    |
| `findings.db`         | SQLite snapshot written incrementally, so an interrupted run stays readable              |

The central history (`~/.code-scanner/history.db`) keeps scans between runs and
feeds the dashboard. It uses schema version 12 and opens no other: a database
with another version is refused and left untouched (ADR 0028). The schema holds
finding origin and supersession, a live progress snapshot (ADR 0015), the
registry of skipped streams (ADR 0017), the dashboard scan queue (ADR 0016),
stored gateway findings and Pi selection reasons. Tables of removed features stay
readable (ADR 0009). A `--reveal` scan stores
finding metadata only: the central database never receives a raw excerpt.

The dashboard (`apps/dashboard`) is served by `code-scanner ui` on a loopback
address. Resumes and added streams use the scan's original file manifest (ADR 0006).
For detectors that use filenames, a resumed result must match both the content hash
and the group's paths. Stopping an added Pi run preserves known binary-file skips.
If a later run without Pi cannot read a file, history records the read error and
keeps the previous Pi result.

## Adding a check

The main path is a new adapter behind the `Detector` port in
`packages/detectors/src/<name>/`. A custom stream or a `customDetectors` entry
needs no change to the pipeline.

A new built-in stream touches a fixed list of places: the id list in the domain,
the concurrency settings in the application layer, the wiring, input and
preflight in `apps/cli`, the dashboard stream labels and the viewer's built-in
stream list. An adapter alone is not selectable and does not show in the report.
Custom detectors run only when selected, and an operator must trust an HTTP
detector's address with file contents before enabling it.

## Security invariants for review

The [security model](security.md) lists them with the reasons. In short:

- Findings are masked before the cache, the history and the report.
- File reads stay inside the repository and are pinned by device and inode.
- Child processes take argument arrays (a shell only caps the file size when
  Gitleaks unpacks archives), with an allowlisted environment, a
  timeout and capped output.
- External streams are opt-in and cannot be enabled by the scanned repository.
- The dashboard listens on loopback only and checks Host, Origin and a token.
