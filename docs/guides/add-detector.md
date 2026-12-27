# How to add one more detector

Two routes for connecting a new open-source detector.

## One more open detector: an honest answer

It connects — through two routes. The shared pipeline (masking, fusion, report,
history, cache) comes free for a new detector through the `Detector` port, but "a full
stream equal to `agw`/`pi`/`oss`" means code changes in the places listed below, not
just a new adapter.

### Route A — a detector from configuration, no code change

`code-scanner.config.json`, passed through `--config` (a trusted file), the
`customDetectors` section:

- `kind: "command"` — an external command without a shell: the full file text on
  stdin, JSONL verdicts `{kind, excerpt, line?, confidence?}` on stdout. The `excerpt`
  is verified against the source text; an unconfirmed finding is dropped with a
  diagnostic.
- `kind: "http"` — `POST {path, text}` to the `endpoint`; the response is
  `{entities: [{type, original, start?, end?}]}`; `kindMap` translates the response
  `type` into a `FindingKind` (`"*"` is the default key).
- Shared fields: `id` (it becomes a legal value of `streams`/`--streams`),
  `concurrency` (1..128), `timeoutMs`, `headersEnv` — header name → env variable name
  (secret values are never stored in the config).

Example trusted configuration (save it outside the scanned repository).
Replace the illustrative command with an installed tool that implements the wire
format above; this example selects no external stream:

```json
{
  "schemaVersion": 1,
  "customDetectors": [
    {
      "id": "mytool",
      "kind": "command",
      "command": "example-lint",
      "args": ["--jsonl"],
      "concurrency": 2,
      "timeoutMs": 30000
    }
  ]
}
```

After verifying the command, enable it explicitly with
`pnpm cli scan /path/to/repo --config /path/to/config.json --streams mytool`.

Enabling is opt-in either way: the `--streams <id>` flag or the `streams` key in the
trusted config (by default custom streams run in none of the sets). The preflight
checks the endpoint/command availability and the presence of the `headersEnv`
variables. In the dashboard such a stream is visible under its `id`.

On egress and trust: a `code-scanner.config.json` found in the root of the scanned
repository is untrusted input: its `customDetectors`, `streams`, `out`, `cache.dir`
and other privileged keys are ignored with a warning; only `schemaVersion`,
`concurrency` and `cache.enabled` apply. A foreign repository by itself will not
attach an HTTP detector or change the stream set — that needs an explicit
`--config`/`--streams` from the operator. Be careful with a `--config` pointing at a
file inside the scanned repository: it counts as trusted, read it before running.
Trust in the endpoint lies with the configuration's owner.

Works if the tool speaks the needed format or wraps into a thin script. Limits: only
the existing `FindingKind`s; calls go strictly per file (path-only pseudo-groups are
not passed to it); a command can theoretically reach the network — trust in it lies
with the configuration's owner.

The format — [openspec/specs/detector-custom/spec.md](../../openspec/specs/detector-custom/spec.md).

### Route B — a full stream in `packages/detectors`

The adapter `packages/detectors/src/<name>/` implements the `Detector` port
(`packages/core/src/application/ports/detector.port.ts`): `scan({item, signal})` →
`{status:"ok", findings}` | `"skipped"` | `"error"`. Findings are returned as
`RawFindingInput` — `{kind, excerpt (raw), span?, confidence, detectorVersion}`: the
pipeline sets id, severity, paths and masking (`normalizeAll` — the single masking
point, `fuseFindings` — merging matches).

Free through the port: masking, fusion, verdicts and coverage, the cache,
`findings.json`/`sarif`/`db`, incremental history and dashboard progress. The cache key
is built from `Detector.version` (`cache.port.ts: cacheKey(sha256, detector.version,
configHash)`; called from `detector-outcome.ts` and `scan-pack*.ts`) — when the
detector's behavior changes, bump `version`, or the cache will return stale findings.
The `detectorVersion` in `RawFindingInput` is the finding's attribution for the report
and fusion, not part of the cache key.

The seams that still require code:

- `DETECTOR_IDS` (`packages/core/src/domain/finding/finding-kind.ts`) — without an
  entry the id does not become a legal `--streams` value.
- `buildDetectors` / `buildOne` (`apps/cli/src/detectors/wire-detectors.ts`) —
  assemble the adapter; wire the input in `apps/cli/src/scan-command/scan-input.ts`
  and any configuration section in
  `packages/core/src/infrastructure/config-file/config-file-parse.ts`.
- `runPreflight` (`apps/cli/src/preflight/preflight.ts`) — add binary, key and endpoint
  checks for the new stream; built-in checks are dispatched explicitly.
- The concurrency limit — `streamLimit` in `scan-pipeline.ts`: without a case the
  stream gets `Detector.concurrency` or the `files` fallback limit. A separate handle
  is `ScanConcurrency` (`scan-types.ts`), merged in `scan-config.ts` with a flag in
  `args.ts`.
- The dashboard catalog — `defaultStreamOptions` (`apps/cli/src/ui/contract/dto.ts`):
  the id comes from `DETECTOR_IDS`, but the label is chosen by a hardcoded mapping — a
  new stream would today get someone else's "pi agent" label. There is no automatic UI
  adaptation: the label and possible sub-engines (like `gitleaks`/`fio` for `oss`) are
  written in by hand.
- The report viewer — `BUILTIN_STREAMS`
  (`apps/viewer/src/findings/finding/finding-labels.ts`); otherwise the stream
  appears as a user stream. Review the built-in id branches in
  `packages/core/src/application/` (e.g. `detector-outcome`, `scan-progress`,
  `scan-stream-resume`; search for the existing built-in ids).
- The help text — `USAGE` in `apps/cli/src/args/args.ts` lists the streams.
- `streamConfigHash` (`stream-config-hash.ts`) — if the stream has output-affecting
  settings, add them to `StreamHashInput`, or the cache will replay stale findings.
- OpenSpec — a behavior change goes through a delta in `openspec/changes/` and a green
  `pnpm spec:check`; document the new stream's egress like the others (the table in
  `docs/guides/checks.md`, `SECURITY.md`).

If you need **a new finding kind**: `FindingKind` is a closed union (`FINDING_KINDS` in
`finding-kind.ts`). Plus `BASE_SEVERITY` (`fusion.service.ts`),
`KIND_ORDER`/`KIND_TITLES`/`KIND_STEPS` (`packages/report/src/render/remediation.ts`;
the SARIF titles come from the same place) and labels in the viewer/dashboard. If the
existing eight kinds are enough — reuse them.

The reference is the `oss` stream: Gitleaks runs once over the set of tracked files,
`scansSkipped: true` gives it path-only pseudo-groups. External calls live only behind
the adapter: `spawn` with an argument array without a shell, an env allowlist, a
timeout.

### Which to choose

- A quick tool check or a rare run — route A: configuration, no code, opt-in.
- A permanent stream with its own preflight, UI label, settings and (possibly) new
  finding kinds — route B per the seam list above. The pipeline needs no change; the
  work is the adapter plus wiring in the composition root and the UI.
