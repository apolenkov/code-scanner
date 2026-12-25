# 0002. Ready-made OSS solutions instead of custom infrastructure

- Status: accepted
- Date: 2026-09-22
- Superseded: —

## Context

A custom `worker_threads` pool (~176 lines: queue, idle-worker list,
worker-death handling) was written for the person-name regexes. No survey of
ready-made infrastructure was done; only detectors were searched for.
Candidates: tinypool (Vitest's pool, dependency-free, ESM), piscina (heavier,
extra features), workerpool (a different execution model).

## Decision

1. Infrastructure uses maintained OSS libraries; custom code only where
   nothing ready exists or the ready option breaks the contract or security.
   The choice is recorded in the commit or an ADR.
2. The person-name pool is a thin wrapper over tinypool: queueing,
   dispatching, restarting crashed workers and shutdown belong to the
   library; the module keeps the domain `scan/close` contract. Data is passed
   once through `workerData`.
3. The `closed` flag stays in the wrapper: tinypool's `destroy()` kills only
   idle workers, and `run()` after it restarts a worker.

## Alternatives

The custom pool (the original version); piscina; workerpool.

## Consequences

- One dependency for `packages/detectors` (via the pnpm catalog, honors
  `minimumReleaseAge`).
- A dead worker no longer drops the pool to zero; it is restarted.
- The pool contract and the parity tests (worker vs in-process call) did not
  change.
