# Layers, the detector contract and extension

Part of the [architecture](architecture.md).

## Layers (onion, enforced ESLint boundaries)

| Layer                 | Contains                                                                                                                   | Forbidden                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `core/domain`         | Finding, FileItem, SkipReason, kindFromAgwType, severityFor, sha256                                                        | any imports outside domain/                                                                           |
| `core/application`    | ports (Detector, FileSource, Discovery, CacheStore), orchestration, masking, fusion, scan-aggregation                      | node builtins (fs/http/crypto/worker_threads/os/process), `process`/`fetch` globals, sibling packages |
| `core/infrastructure` | git-discovery, file-source, encoding, env-domains, config-file, custom-specs, cache-adapter                                | —                                                                                                     |
| `packages/detectors`  | `agw/` `pi/` `oss/` — ready-made checks; `custom/` — further extension                                                     | cross-imports between streams                                                                         |
| `apps/cli`            | composition root: flags, config, preflight, wiring; the `ui/`, `central/`, `pi/` folders                                   | importing `ui/` from `central/` and `pi/`                                                             |
| `packages/report`     | writer + templates                                                                                                         | —                                                                                                     |
| `packages/history`    | the SQLite history (`history.db`) and the portable `findings.db`, history schema                                           | —                                                                                                     |
| `apps/dashboard`      | React dashboard for history and the findings catalog                                                                       | —                                                                                                     |
| `apps/viewer`         | React SPA, compiled into the report's single-file `index.html`                                                             | —                                                                                                     |
| `packages/e2e`        | end-to-end and live (canary) tests, measurements, the offline `oss` check and the live Pi measurement on the recall corpus | —                                                                                                     |

## The detector contract (port)

```ts
interface Detector {
  id: DetectorId;
  version: string; // part of the cache key and detectorVersion
  piReviewProvenance?: PiReviewProvenance; // trusted identity of the Pi route and model
  scansSkipped?: boolean; // sees path-only pseudo-groups
  dependsOnPaths?: boolean; // receives all paths of identical files; paths are part of the cache key
  concurrency?: number; // its own parallelism limit (custom detectors)
  batching?: DetectorBatching; // optional: packing small groups (agw always; pi by default, turned off with --no-pi-batch)
  scan(input: DetectorInput): Promise<DetectorResult>;
}
```

An adapter must return one of the `DetectorResult` variants:

- `{status:"ok", findings: RawFindingInput[], diagnostics?, usage?}`
- `{status:"skipped", reason, diagnostics?}` — the detector's own limit
  (e.g. `pi-file-too-large`) — counted in coverage as skipped
- `{status:"error", code, message?, findings?, usage?}` — a typed error.
  `findings` carry what was found next to the failure (the second `oss`
  engine): they are masked and go into the report, but the file is not
  considered checked and is not written to the cache. Such a file's verdict is
  `error`: a run with no findings exits with code `3`, and skips do not change
  the code.

If an adapter does throw, `guardedScan` turns it into
`detector-unhandled`; the remaining files keep being checked.

`RawFindingInput` = `{kind, excerpt (unmasked), span?, confidence,
detectorVersion}` — **without** id/detectors/severity/paths: the pipeline
fills those in. `normalizeAll` masks findings before they are written to the
cache and the regular report. `--reveal` mode deliberately keeps unmasked
excerpts in the report directory; the central history does not store them.

## How to add a check

The main path is to plug a ready analyzer into the `Detector` port. That is
how AGW, `pi`, Gitleaks and the local person-name rules already work. A new
adapter lives in `packages/detectors/src/<name>/`. For the **custom** stream
and for `customDetectors` the main pipeline needs no change: it is bounded by
the shared `concurrency.files` read limit, and the catalog counts it as a
user stream.

For a new **built-in** stream an adapter alone is not enough: `pi` is wired
into the core pipeline's stages, and the stream list is closed. The checklist
of edit points:

1. `packages/core/src/domain/finding/finding-kind.ts` — `DETECTOR_IDS`;
2. `packages/core/src/application/scan-result/scan-types.ts` — a field in `ScanConcurrency`
   and a branch in `streamLimit` (`scan-pipeline.ts`); without it the stream
   gets the `concurrency.files` limit;
3. `apps/cli/src/detectors/wire-detectors.ts` — assembling the adapter (`buildOne`),
   `apps/cli/src/scan-command/scan-input.ts` — input, and `apps/cli/src/preflight/preflight.ts` —
   the stream check; the stream's configuration section, if it has one, goes
   in `packages/core/src/infrastructure/config-file/config-file-parse.ts`;
4. `apps/cli/src/ui/contract/dto.ts` — the label in the stream catalog
   (`defaultStreamOptions`); otherwise the stream will be labeled `pi agent`;
5. `apps/viewer/src/findings/finding/finding-labels.ts` — `BUILTIN_STREAMS`; otherwise the
   stream shows up as a user stream;
6. the `detector.id` branches in `packages/core/src/application/`
   (`detector-outcome`, `scan-progress`, `scan-stream-resume` and others) —
   check `git grep '"pi"'`.

If you add only the adapter, the stream will not be selected and will not
appear in the report.

For special tools there is an **optional extension**, `customDetectors`: a
command receives the file text on standard input, an HTTP detector receives
`{path, text}` at the given address. These checks run only when chosen
explicitly. Before enabling an HTTP detector, the operator must verify the
address and the permission to send file contents there. The configuration
format is described in `openspec/specs/detector-custom/spec.md`.
