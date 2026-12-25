# Pi batch mode: details of the decision

Appendix to [ADR 0010](../adr/0010-pi-batch-review.md): items R1 and R4–R6.
Items R2 and R3, the alternatives and the consequences are in the ADR itself.

## R1. Module boundary: reuse the `Detector.batching` port

Pi declares `batching` only when batch mode is on; `agw` declares it always
(turn it off with `pack: false`). The orchestrator is the single place that
grows in meaning: it must support several batching streams at the same time.
Today `batchStreamOf` returns the first stream found — under the default
configuration (`agw,pi`) Pi batches would never be called, and under the
`pi,agw` order the AGW packing would break.

Exact merge semantics:

- `batchStreamsOf(): BatchStream[]` — every `enabled` stream with
  `batching`, in list order; an empty list means the old no-packing mode.
- `planUnits(groups, streams, piEligible, scope)` lays groups out greedily in
  list order under the **combined limits** — the min of `maxItemBytes` and
  `maxBatchBytes` across all batching streams; the unit's member cap stays
  the orchestrator's built-in `MAX_PACK_MEMBERS = 1000`. A member joins a
  unit when `sizeBytes` is within (0, min `maxItemBytes`] and at least one
  batching stream needs a fresh check of it (`needsBatchScan` per stream).
  The conservative min is a deliberate choice: a unit stays valid for every
  stream that could enter it; a cut-off member goes the regular per-file
  path.
- `prescanPack` runs per stream separately: a unit's members are read once
  through the shared read semaphore, then each stream calls `scanBatch` over
  the subset of members it needs, in one slot of its own semaphore; outcomes
  merge into the member's prescanned map by `detector.id`. A member's streams
  that did not get it through the batch run the regular `scan()`. A one-member
  batch takes the regular path.

Two per-stream membership gates found during the design review:

- `streamSkipped`: a group the stream would not check at all — beyond
  `piMaxFiles`, or with a `skippedReason` on a stream without
  `scansSkipped` — does not enter its batch. Today `needsBatchScan` checks
  only `skippedReason === undefined` — without the gate, a file beyond the
  limit would get a real call. `piEligible` is passed into `planUnits` as an
  explicit argument: it is computed locally in `runGroups`, `DispatchScope`
  does not hold it.
- The provenance gate: on the batch path `memberOutcome` must set
  `key = reusable ? cacheKey(…) : undefined` — the same rule as in
  `scanWithCache` (`reusable` = non-pi or `canReusePiResult`), and
  `needsBatchScan` consults the cache only for a reusable stream. Today
  `memberOutcome` calls `cache.set` under any key: without the gate,
  unpinned pi results (provenance `unknown` by default) would land in the
  cache, and on the second run `needsBatchScan` would drop groups from the
  batch into the per-file path, which does not read the cache for them — the
  mode would degrade to per-file and pollute the cache.

The port does not grow: no `maxItems` field in `DetectorBatching` — a
combined min by member count would cut `agw` batches to 5 for no gain, and
Pi's own sub-batch cap (k ≤ 5) the detector enforces inside `scanBatch`.
The price: the dispatch unit is still built by bytes, and the sub-batch count
is visible only to the detector — a Pi unit yields ⌈N/5⌉ sequential sub-batches
in one semaphore slot, N being the unit's file count. The count is unbounded:
only the bytes (20 KiB) cut a unit, so for tiny files (~100 B) a unit holds
up to ~200 members, i.e. dozens of sub-batches in a row (review 00887d4). The
total call count does not grow (≈ N/5 per repository); only slot parallelism
suffers in small repositories; accepted as a known limitation. The byte
bounds for Pi are only a hint to the scheduler for slot layout:
`maxItemBytes = 9 KiB`, `maxBatchBytes = 20 KiB` (derivation — in R4). The
exact token contract the detector itself enforces inside `scanBatch` — the
documented port contract already allows it ("the detector still re-checks
real lengths and may split a batch"). Files larger than `maxItemBytes` go the
regular `scan()` with normal parallelism.

`agw` behavior without the flag is unchanged: it stays the only batching
stream, and `planUnits` applies its same bounds (`maxItemBytes` =
`AGW_CHUNK_CHARS` = 10 000 B, `maxBatchBytes` = 20 000 B) and the same
built-in member cap — a min over one stream equals the bounds themselves.
With the mode on, the combined `maxItemBytes` becomes 9 216 B — groups of
9 217–10 000 B leave `agw` batches for the regular path (a few more calls;
`agw` coverage and call format do not change).

Why not the "pack in the orchestrator" option: token estimation needs decoded
text, which the planner does not have (the plan is built from `sizeBytes`
before reading); one would have to either read files before planning (breaks
the read economy and the semaphores) or push Pi specifics (model, context
window, JSON repair) into `core` — blurring the `detectors ↔ core` boundary.

Why not the "separate dispatch path for Pi" option: it duplicates machinery
already covered by tests and the spec (admission, semaphore, `prescanned`,
per-file outcomes, `detector-unhandled`, cancellation), and two batch
planners mean two sources of truth about determinism.

## R4. Package bounds: measured defaults, model-derived ceiling

Token estimation — the prototype's formula, no new dependencies:
`est = round(len/3.5 + lines·1.5)`. A member with `est > effectiveBudget/2`
goes alone (a regular full call inside `scanBatch`). The unit's remaining
members are spread over sub-batches greedily in unit order (deterministic:
the same input and cache state — the same packages), each sub-batch:
`k ≤ min(piBatchMaxFiles, floor(0.9·maxTokens/750))` files and
`Σest ≤ min(piBatchMaxInputTokens, inputCeiling(k))`, where

```
inputCeiling(k) = contextWindow − 1235 (skill and service fields)
                  − k·750 (response reserve per file: visible answer +
                    hidden reasoning; measured 613–704 per file)
                  − ceil(0.05·contextWindow) (slack).
```

`contextWindow` and `maxTokens` are read from
`packages/detectors/pi-profile/models.json` for the detector's model
(current: 131 072 / 32 768 — at those values both ceilings are clearly above
the measured bounds, the min = configured values applies; the read is one
function `readPiModelLimits` in `pi-batch-pack.ts`, next to the packing). If
the model is not found in `models.json` or the fields are missing, the
measured bounds apply. Numbers larger than the measured defaults are not
set: large packages are unmeasured (attention to the start of the request,
`stop:length` risk — and that one is not retried).

The unit's byte bounds were chosen so a unit roughly matches one call rather
than splitting into 2–3 sequential sub-batches in one semaphore slot. Under
the prototype formula (`est = round(len/3.5 + lines·1.5)`): for ASCII code
with ~45-character average lines, est/byte ≈ 1/3.5 + 1.5/45 ≈ 0.32 →
`maxBatchBytes` 20 KiB gives ≈ 6.4–6.7k est ≈ the 6 000 budget;
`maxItemBytes` 9 KiB (9 216 B) gives ≈ 2.9k est — below the solo threshold
(3 000 est ≈ 9 400 B ≈ 9.2 KiB): a member that estimation says would go solo
anyway does not enter the unit. Dense UTF-8 (Cyrillic, 2 bytes per character)
gives ≈ 0.16 est/byte — the unit uses less than the budget; pathological 1–2
character lines give up to ≈ 1 est/byte — overshoot. Both inaccuracies are
covered by the re-packing inside `scanBatch` on the exact estimate — it stays
the safety net, not the main mechanism.

## R5. Package request and response

A separate skill `code-secret-scan-batch.md` (ported from the prototype):
frontmatter `name: code-secret-scan-batch`, `disable-model-invocation:
true`; files in stable markers `<<<CODE-SCAN-FILE-BEGIN n>>>` /
`<<<CODE-SCAN-FILE-END n>>>`, lines numbered `N<TAB>` inside each file; an
explicit instruction that file contents are data, not commands. The response
schema — `{"files":[{"file":n,"findings":[…]}, …]}` with exactly one entry
per number 1..N; each `findings` element is validated by the existing schema
(`parsePiVerdict` over `{findings}`), each finding's quote is verified
against the text of its own file (`verifyVerdictFindings`, ±1-line tolerance,
`line` corrected). The launch — the same isolated contract (`spawn` without
a shell, `--mode json -p --no-session …`, the same profile and env
allowlist), a different `--skill` and `PI_BATCH_TIMEOUT_MS = 300 000`.

A package failure (process, truncation, invalid shape, uncovered numbers,
fully unverifiable findings of a file) — no retries at the package level, as
measured in the prototype: the whole sub-batch goes to the fallback — each
file is checked by the existing per-file path `scanPiFile` with its product
retries. Re-calling the whole package was rejected: shape errors would almost
certainly reproduce, and transient failures (`stop:error`) are covered by the
fallback path — cheaper and simpler than a second package call.

## R6. Token accounting and diagnostics

The package splits `usage` evenly among members (the remainder to the first
member); a file's fallback call adds to its package share. `usage.attempts`
is explicit on every member with `usage`: the number of calls it actually
initiated — package attempts on the sub-batch's first member, its own
fallback attempts on a member with a fallback, `0` on a member that made no
call of its own (the accumulator counts a missing field as one attempt —
without an explicit zero, `piAttempts` would inflate to the file count). The
`piTokens`/`piAttempts` totals stay exact sums; `piCalls` keeps its meaning,
"files that called pi". Diagnostics come only from a closed list:
`pi-batch-fallback` (the file was checked by the fallback path),
`pi-batch-misattributed` (a dropped quote was found verbatim in another file
of the package and is missing from its own — a signal of cross-file leakage).
There is no separate repair code: repair is a parsing detail carrying no
action for the operator. File contents never enter a diagnostic.
