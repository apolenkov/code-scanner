# 0010. Pi batch mode (opt-in)

- Status: accepted
- Date: 2026-10-01
- Superseded: 0011 (partially: the "the mode is off by default" item)

## Context

Pi checks each SHA group in a separate `pi` process: the `code-secret-scan`
skill, one file in markers, one verdict `{findings:[…]}`. That gives a simple,
proven scheme, but the model re-reads the request's fixed part (the skill
instructions and the service framing) for every file.

A measurement (report and prototype outside the repo) tested checking several
files together in one call on the tuning part of corpus C9 v2 (100 files: 60
labeled cases, 40 clean; pi `0.99.2`, model `model-a`):

- pilot B1: 60 of 60 files in 25 batched calls + 5 per-file fallbacks (30
  calls vs 60); input 133 005 tokens, output 40 274; weighted savings at
  `w=4` — 40.6 % (the pilot's 30 % threshold passed);
- across all runs: savings 38.2 % against the stated full baseline and 32.0 %
  against the measured full runs; all 12 "file × run" pairs kept a quality
  score of 1.0000 — no loss of finding recall;
- the package bound in the measurement: up to 5 files and up to 6 000
  estimated input tokens; response repair — append up to two closing
  `}`/`]` for brackets unclosed outside strings; the remaining non-parse
  failures were `stop:error` and one invalid finding record.

The comparison in the measurement is uneven: the reference full runs lost
8/5/1 files to `pi-error` without retries (the prototype has no product
retries), and the prototype's packing was first-fit-decreasing by `est` over
the whole corpus; the product packs differently — greedily in unit order
inside a byte batch — so the savings figures do not carry over directly.
NOT VERIFIED: savings against the product `full` with retries and under the
product's packing (greedy in unit order, not the prototype's
first-fit-decreasing) are unmeasured; the tariff was not obtained. The
confirming product measurement is the plan's final manual step, the task's
closing condition (not the condition for making the mode the default).

The batch mode was designed as **optional**: by default the product must stay
byte-for-byte the same (`request/v3`, `streamConfigHash`, cache key), and a
package result must not mix into the cache and resume of per-file results.
This document records the design before implementation (stage 1 of the
task): there is no product code at this stage.

The repository already holds packing machinery for AGW (ADR 0005): the
optional `Detector.batching { maxItemBytes, maxBatchBytes, scanBatch }`
capability, the deterministic batch planner `scan-pack-plan.ts` and the
executor `scan-pack.ts`, where a batch is the admission unit and one stream
semaphore slot, and each member's result goes through the regular per-file
pipeline (normalization, cache, resume, history). Comments and the
`scan-orchestration` spec currently state: "only `agw`; Pi always checks
groups one at a time".

## Decision

### R1. Module boundary: reuse the `Detector.batching` port

The text moved to [the appendix](../architecture/pi-batch-implementation.md#r1-module-boundary-reuse-the-detectorbatching-port).

### R2. Identity: a detector version suffix

The enabled mode gives the detector the version `pi@0.7.0:<modelId>+batch`
(the detector key stays `pi` — `detectorIdVersion` only checks the `pi@`
prefix). This is the single change point; from there the suffix spreads
through existing channels:

- `cacheKey(sha256, detector.version, configHash)` — batched and per-file
  cache entries are separated without new fields;
- `piReviewProvenance.detectorVersion` → `streamConfigHash` → `configHash` —
  the enabled mode changes the run's configuration hash;
- `request.detectors` (`id@version`) and `detectorFp` on resume — a run in
  the other mode does not reuse stored results (fingerprint mismatch →
  `incompatibleResume` → recompute without applying old data).

The alternative "a new field in `streamConfigHash`/the request snapshot only
when enabled" was rejected: it adds nothing beyond the version suffix but
requires editing frozen hashing channels. The alternative "keep the version
without a suffix" was rejected: the batched and per-file result of one file
are different evidence (answers of different requests), mixing them under one
key is not allowed; the suffix's price — switching the mode cools the cache of
all streams (`configHash` is shared), which is correct: the run configuration
changed.

The disabled mode touches nothing: `request/v3`, `streamConfigHash`,
`ScanRequestSnapshot`, the golden tests
`request-fingerprint.golden.test.ts` and `stream-config-hash.golden.test.ts`
stay unchanged.

### R3. Enabling: a flag and the trusted config

- CLI: `--pi-batch` (boolean, patterned on `--no-cache`/`--reveal`).
- Config (only `--config`, the trusted file): `piBatch` (boolean) plus the
  optional bounds `piBatchMaxFiles` (integer 1..64, default 5) and
  `piBatchMaxInputTokens` (integer > 0, default 6 000) — file only, no CLI
  flags (patterned on `fioTaskTimeoutMs`). `piBatchMaxInputTokens` has no
  upper bound: the ceiling is already cut by `inputCeiling` from the model in
  `models.json` (R4), and tying it to the current model would go stale with
  it.
- The auto-discovered `code-scanner.config.json` in the scanned repository is
  untrusted input: all three keys are added to `REPO_LOCAL_STRIPPED_KEYS` (a
  repository must not enable a mode that changes how its files are shown
  jointly to the model, nor stretch unmeasured bounds).
- The removed `--pi-mode` and `--pi-triage-threshold` do not come back
  (ADR 0009).
- The mode is a property of the run configuration assembled by
  `detectorInput` (the shared detector-assembly point for `scan` and for UI
  launches). `ui`/`serve` have no trusted-config channel and the repo-local
  key is stripped — the mode cannot be turned on from the dashboard; in the
  dashboard an enabled mode is visible without new fields:
  `ApiScanRequest.detectors` shows `pi@0.7.0:<model>+batch`, findings carry
  the same `detectorVersion`, `pi-batch-*` diagnostics show in the summary. A
  toggle field in `StartScanRequest`/the new-run form is a separate task once
  its value is confirmed.

### R4. Package bounds: measured defaults, model-derived ceiling

The text moved to [the appendix](../architecture/pi-batch-implementation.md#r4-package-bounds-measured-defaults-model-derived-ceiling).

### R5. Package request and response

The text moved to [the appendix](../architecture/pi-batch-implementation.md#r5-package-request-and-response).

### R6. Token accounting and diagnostics

The text moved to [the appendix](../architecture/pi-batch-implementation.md#r6-token-accounting-and-diagnostics).

## Alternatives

- **A. Packing in the orchestrator (the core knows tokens).** Pro: one
  planner. Con: the core reads texts before planning or receives a token
  estimator/model — a boundary violation; the planner still must leave the
  detector a re-pack by exact size.
- **B. A new separate port for Pi.** Pro: an exact contract for Pi. Con:
  duplicates `runUnit`/`prescanPack`/semaphores; two batch plans — double
  determinism and double cache/resume gates.
- **C. A mode field in `streamConfigHash` instead of the version suffix.**
  Pro: explicit shape. Con: duplicates what the version already gives; one
  more edit to a frozen channel; the outcome — same `configHash`, same
  `detectorFp`.
- **D. Fallback: partial (only failed files).** Con: a package response with
  a broken shape or skipped numbers is not trustworthy in part; the whole
  package to fallback — simple, measured behavior.
- **E. Retry the whole package before fallback.** Con: shape errors
  reproduce; `stop:length` is not retryable; the prototype showed the
  fallback path is enough to pass the savings threshold.
- **F. Split package tokens by est weight.** Con: looks more precise than it
  is; even split is simpler, and the approximation is marked explicitly.

## Consequences

- Batch mode is opt-in (see ADR 0011: on by default since 01.10.2026);
  without the flag no identity form changes and the golden tests stay alone.
- The enabled mode changes the run's `configHash`: toggling the mode makes
  every stream's cache miss once (old-mode entries stay valid for old-mode
  runs).
- A mixed resume (batched ↔ per-file) does not reuse pi results: a
  `detectorFp`/`configHash` mismatch → recompute; history is readable, schema
  v8 does not change.
- The measured savings are ~32–38 % vs the prototype's full run on the tuning
  part (no retries, FFD packing); against the product `full` with retries and
  under product packing they are unmeasured — NOT VERIFIED in "Context"; on
  large files and other models unmeasured — the bounds rest on what was
  measured.
- A dispatch unit holds one semaphore slot of each batching stream for
  several sequential calls (for Pi — ⌈N/5⌉ sub-batches in a row, dozens for
  tiny files, plus fallbacks; that is the price of the in-detector cap k ≤ 5
  instead of a `maxItems` in the port); concurrent-process limits are
  honored.
- File contents together in one request — a new cross-file injection surface;
  the measures are in R5 and the spec checklist. Residual risk: quote
  verification catches only positive leakage (a quote attributed to a
  neighbor file); suppression of a neighbor's findings by injection
  ("file 2 clean") is undetectable — on its own, an argument to keep the mode
  off by default.
- Out of this delta's scope: a mode toggle in the dashboard, bound config
  keys in the CLI, corpus measurement tools.
