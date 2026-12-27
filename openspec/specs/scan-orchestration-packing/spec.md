# scan-orchestration-packing Specification

## Purpose

This spec describes packing small groups into shared stream requests and stopping during
such a call. It is split out of `scan-orchestration`; the shared domain requirements live
there.

## Requirements

### Requirement: Packing small groups into shared stream requests

A detector with the optional `batching` capability (`agw` always declares it, `pi` by
default unless batch mode is turned off by the explicit opt-out
`--no-pi-batch`/`piBatch:false`, spec detector-pi-agent "Pi batch mode") MUST receive small
groups in batches. The consumer is the owner of a repository with a very large number of
small files: the request count must grow with the total volume, not with the file count.

#### Scenario: Small files go in batches

- GIVEN 32 small files and a detector with `batching`
- WHEN a scan
- THEN the number of `scanBatch` calls is far below the file count, `scan` is
  not called, the stream coverage — 32 checked, and a finding is attributed to its
  own file.

### Requirement: Parallel batching streams in the orchestrator

The orchestrator MUST support several `batching` streams at once and MUST keep all rules:

```text
- batches (units) are planned before the start, deterministically: groups go in list order, a unit closes on the combined limits of all batching streams — the min over `maxBatchBytes` (the sum of `sizeBytes`, the upper estimate of length in UTF-16 units) and the min over `maxItemBytes` — and the smallest declared `maxMembers`, subject to the built-in member cap; a unit takes only groups whose `sizeBytes` is at least 1 and at most the min `maxItemBytes` and whose fresh check at least one batching stream needs;
```

#### Scenario: The shared batch is bounded by the strictest stream

- GIVEN two batch-mode streams with different byte limits
- WHEN the orchestrator plans batches
- THEN batches go in list order and close on the smaller `maxBatchBytes` (or on the
  smaller of the declared member limits and 1000), groups bigger than the smaller `maxItemBytes` go alone and do not
  close an open batch; a repeat run gives the same batches.

### Requirement: When a group needs a fresh check

- a group needs a fresh check by a stream when it has no result of that stream in cache or
  resume, and is not technically skipped for that stream; cache and resume are consulted
  only for a stream with a reusable result (for `pi` — with both provenance pins
  `modelRevision`/`routeFingerprint`): the result of a non-reusable stream MUST NOT be
  written to cache and MUST NOT be read from it.

#### Scenario: A pi result without provenance pins is not cached

- GIVEN batch mode and `pi` without the `modelRevision`/`routeFingerprint` pins
- WHEN the first and second scans run
- THEN the `pi` results are not written to cache and not read from it; on the
  second scan the `pi` groups are planned into units again and `scanBatch`
  is called again.

### Requirement: Requests only for the changed file

- changing one file that has no result of this stream in cache or resume gives requests
  only for it, while the other results stay in force;
- a stream's batch subset MUST NOT include a group that this stream would not check at
  all: this stream's technical skip (`streamSkipped` — for example, a group beyond
  `piMaxFiles`, or a `skippedReason` for a stream without `scansSkipped`).

#### Scenario: A technically skipped group does not enter the batch

- GIVEN the `pi` stream in batch mode with `--pi-max-files 10`, and the eligible group
  list is longer
- WHEN units are planned
- THEN groups beyond `piMaxFiles` are not included in the `pi` batch subsets and get a
  technical skip as usual.

### Requirement: Batch reading and semaphore slots

```text
- the batch is the admission unit: the unit's files are re-read through the shared read semaphore, then each batching stream calls `scanBatch` over its member subset, and each such call takes one slot of that stream's semaphore; a stream's concurrent call count stays within its limit, and memory is bounded by the batch size and the admission window;
```

```text
- each group's result in each stream goes through the same normalization, cache write (a reusable stream only), coverage accounting, `onGroupCompleted` and resume keys as a single-group `scan` result; a group's streams that did not get it through the batch run as usual;
```

```text
- a single-group unit takes the regular `scan` path; a stream's one-member subset inside a larger unit still goes through that stream's `scanBatch` (its contract must handle a one-file input);
```

- a wrong result count and an exception from a stream's `scanBatch` MUST give `detector-unhandled` to every group that call checked, without stopping the run and without touching other streams' outcomes; a file changed on disk errors only that file;
- a signal or deadline cancellation MUST prevent the `scanBatch` call for a not-yet-started batch of every stream; an unfinished result of a cancelled batch counts as a skip, as with a regular `scan`.

#### Scenario: One changed file leaves other caches alone

- GIVEN 20 files are checked and sit in the cache; one file changed
- WHEN a repeat scan
- THEN the request goes only for the changed file (a regular `scan`),
  `scanBatch` is not called.

#### Scenario: A batch without losing resume and history

- GIVEN files were checked in batches, and `onGroupCompleted` collected the resume keys
- WHEN a repeat scan with that resume
- THEN neither `scan` nor `scanBatch` is called
- AND `onGroupCompleted` was called once per file in the first scan.

#### Scenario: A batch failure does not kill the run

- GIVEN a stream's `scanBatch` returns a wrong result count or throws
- WHEN the scan
- THEN every file that call checked is a `detector-unhandled` error, other streams'
  outcomes are untouched, and the run finished.

#### Scenario: Both batching streams get their batches

- GIVEN `agw` and `pi` both declare `batching` (batch mode is on — by default)
- WHEN the scan
- THEN each stream gets a `scanBatch` over its member subset of the unit, in a slot of its
  own semaphore; a member only one stream needs gets the other stream's outcome by a
  regular `scan`.

### Requirement: Stopping during a shared batch call

A stop (signal or deadline) during a `scanBatch` call MUST NOT drop an already received
result: the batch members go through the regular group path with the stream's ready
result, a completed result is counted, and an unfinished (cancelled) one counts as a skip,
as with a regular `scan`. After a stop or deadline arrives, the orchestrator MUST NOT start
`scanBatch` for a new batch.

#### Scenario: A manual stop during the call

- GIVEN a four-small-file batch where `scanBatch` returns cancelled results
- WHEN the cancel signal arrives during the call
- THEN the stream coverage is `checked: 0, skipped: 4, errors: 0`

#### Scenario: The deadline arrives during the call

- GIVEN a deadline with a grace period that arrives during `scanBatch`, and completed results
- WHEN the call returns
- THEN all four members are counted as checked and got `onGroupCompleted`
