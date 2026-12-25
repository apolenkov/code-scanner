# 0024. Two pin contexts for tail recovery

- Status: accepted
- Date: 2026-10-07
- Superseded: —

## Context

A full scan and its single retry have different input fingerprints. The shared
provenance check rejected successfully completed groups after the first retry,
even though verifyBaseScan had already proven the original inputs unchanged.
History consolidates findings; the check over all past runs cannot simply go.

## Decision

Only storedResultsForStream takes a StoredResultFingerprint with an optional
baseInputFp. After a successful verifyBaseScan, the composition root passes the
original configHash. Full-scan keys are compared against the verified
baseInputFp; stream-run keys against the exact current inputFp and detectorFp.
The ambiguity check uses the same two contexts.

Without baseInputFp the old strict rules apply. An old rebased scan, an
incompatible stream run, a detectorFp change and a legacy key without run_id
stay a miss. completedKeysForStream gains no new semantics.

## Alternatives

A list of accepted hashes or turning the provenance guard off lets stale
results through; not applied. A separate per-run results table needs a
migration and widens the fix.

## Consequences

An added and re-verified stream recovers successful groups without the cache
while keeping findings. The owning SQLite regression tests both contexts and
the refusals; the manager regression passes two retries with a group that
succeeded from the start.
