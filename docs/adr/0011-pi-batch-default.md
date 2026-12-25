# 0011. Pi batch mode by default

- Status: accepted
- Date: 2026-10-01
- Superseded: —

## Context

ADR 0010 introduced the Pi batch mode as opt-in (`--pi-batch`, trusted
`piBatch*` keys): by default the product had to stay byte-for-byte the same,
and making the mode the default was postponed until a confirming product
measurement.

The measurement is done and accepted (report outside the repo, verdict PASS):
weighted savings 32.5 % at an output weight of 4, per-run minimum 30.6 %; the
batch mode's recall is 60/60 vs 59–60/60 for per-file; Pi errors — 0; model
calls — 41 instead of 100.

Known measurement limits this ADR does not lift:

- one corpus and one model — portability of the numbers to other corpora and
  models is unproven;
- the model revision is unknown (`modelRevision` not recorded in the report);
- the tariff was not obtained — savings are measured in tokens, not money;
- the residual risk from ADR 0010 stands: suppression of a neighbor file's
  findings by injection ("file 2 clean") is not detected by quote
  verification — whether it is a defense or not, only a comparison against a
  per-file reference on a given corpus knows.

The agent's objection to the owner (the suppression residual risk, the single
corpus and model, a one-time cache-key change for all runs) was raised once;
the owner confirmed default-on by a decision of 01.10.2026 — this ADR records
the decision and its costs without revisiting it.

## Decision

- **The default lives in the configuration-resolution layer.** The `pi`
  stream runs in batch mode without flags or configuration: the detector
  carries version `pi@0.7.0:<modelId>+batch` and declares `batching`.
  `ResolvedScanConfig.piBatch` is a required boolean
  (`flag ?? trusted config ?? true`); the detector over the API stays opt-in
  (`batch` in the options) — the default is decided by assembly, not by the
  adapter.
- **Symmetric opt-out.** `--no-pi-batch` and the trusted `piBatch: false`
  return the old per-file mode byte for byte: version without the suffix,
  `request/v3`, `streamConfigHash` and cache keys as before. `--pi-batch`
  stays valid as an explicit enable (a no-op in meaning); the pair
  `--pi-batch` + `--no-pi-batch` is a usage error, code 2.
- **The trust boundary is unchanged.** Repo-local `code-scanner.config.json`
  still strips `piBatch`, `piBatchMaxFiles`, `piBatchMaxInputTokens`: the
  scanned repository can neither enable nor disable the mode, nor move the
  package bounds.
- **Resume and add-stream.** A scan recorded before the default change (the
  `pi` version without `+batch`) is rejected under the active default by the
  shared fingerprint check (`resume-mismatch`, `reason: config-hash`) both on
  resume and on a stream top-up run; the message states that the scan is not
  resumable and suggests a new scan `code-scanner scan --no-pi-batch` (the
  old per-file mode, whose cache is reused). The signature "the only
  difference is the `+batch` suffix on `pi`" is excluded from same-scan
  recompute (rebase): a mode change alters the evidence contract of the
  recorded results and must not happen silently. Other C8-era mismatches
  (model drift, other streams) keep the old recompute.
- **UI/serve have no opt-out channel.** `ui`/`serve` accept neither the
  trusted `--config` nor the mode flags: the dashboard always assembles the
  `+batch` identity. Consequence: a per-file scan started before the upgrade
  cannot be resumed or topped up from the dashboard — the refusal points to a
  new scan from the CLI. A hidden UI toggle is not introduced.

## Alternatives

- **Keep the mode off by default** (the ADR 0010 status quo): minimal risk,
  but only operators who know the flag get the savings; the measurement
  confirmed quality on the reference corpus — the owner accepted the default.
- **Enable batch mode only for large repositories** (a file-count
  threshold): it complicates the identity contract — the same repository
  would get different detector versions by size, breaking resume/cache
  continuity; rejected.
- **Silent recompute of old scans on resume** (the current C8 semantics):
  simpler for the user, but it swaps the evidence mode inside a scan behind
  the operator's back; rejected — a refusal with a hint takes its place.

## Consequences

- New runs with the `pi` stream get the `+batch` identity and a new
  `configHash` (it includes `piReviewProvenance.detectorVersion`):
  `configHash` is shared by the run and is part of every stream's cache key,
  so a run with `pi` misses the cache of ALL its streams once after the
  upgrade, including the paid `agw` (default `agw,pi`): the first run after
  the upgrade calls AGW again too. Runs without `pi` (e.g.
  `--streams oss|agw`) keep their old `configHash` and keep hitting the old
  cache. Old per-file entries stay valid for `--no-pi-batch` runs (the same
  identity); nothing is evicted from the cache — they pile up until the cache
  directory is cleaned by hand.
- Opt-in-era scans (`pi@…+batch` in history) resume and accept a top-up run
  under the new default normally — the identity is the same.
- Per-file scans in history stay readable (schema v8, no migrations) but do
  not resume and do not accept a top-up run under the new default. Known
  limitation: a Pi scan stopped before the upgrade cannot be continued either
  from the dashboard or from the CLI — a new scan is required (for the old
  per-file mode: `code-scanner scan --no-pi-batch`; its per-file cache is
  reused).
- The residual risk of finding suppression by injection from a neighboring
  file of the package becomes default behavior; profiles with a paranoid
  threat profile can run with `--no-pi-batch`.
- The first operational regression on another corpus/model is a signal to
  revisit the default in a new ADR.
