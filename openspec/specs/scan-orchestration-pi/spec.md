# scan-orchestration-pi Specification

## Purpose

This spec describes choosing groups for pi, pi coverage, the limit and the retry pass. It is
split out of `scan-orchestration`; the shared domain requirements live there.

## Requirements

### Requirement: Choosing groups for pi

The orchestrator MUST hand the `pi` stream all eligible SHA groups: there is no selection
decision. The order of `pi` calls MUST be deterministic by the group's canonical path;
`piMaxFiles` MUST apply to the sorted list of eligible groups.

#### Scenario: Every eligible group goes to pi

- GIVEN the `pi` stream without batch mode, and 10 eligible groups
- WHEN scan
- THEN 10 `pi` calls ran in canonical path order; there are no
  `not-selected` decisions.

#### Scenario: Batch mode covers the same groups

- GIVEN the `pi` stream with `--pi-batch` and the same 10 eligible groups
- WHEN scan
- THEN all 10 groups are checked (in batches or singly), and there are no
  `not-selected` decisions; when the batches succeed the number of pi calls is below 10,
  and a failed sub-batch adds one per-file fallback pass per member.

### Requirement: Technical pi skip for large files

The technical `pi` skip (a file above the detector's `maxFileBytes` limit) MUST stay a
technical skip. The `agw`, `oss` and user streams work independently of `pi`. In batch mode
a share of a shared call also counts as a call: a group is covered either by its own call or
by batch membership — determinism and full selection stay.

#### Scenario: A file above the pi limit is not sent to the model

- GIVEN the detector `pi` has a `maxFileBytes` limit, and the only eligible file passed
  reading and is larger than that limit
- WHEN a scan runs with `pi` and other streams
- THEN `pi` does not call the model and returns `skipped` with reason `pi-file-too-large`;
  the file verdict without errors and findings is `skipped` with reason `detector-skip`;
  other streams are not bounded by this limit.

### Requirement: pi coverage

The `pi` stream MUST account for the coverage of each path in the states `checked`,
technical skip, `not-selected` and `error`. `summary.json` MUST contain path counters:
eligible (`eligible`), selected (`selected`), checked (`checked`), not selected
(`notSelected`), errors (`error`) and technically skipped (`technical-skipped`), plus the
number of `pi` calls across SHA groups. In new runs the `notSelected` counter MUST stay zero —
the v2 format does not change for readers.

#### Scenario: The summary tells the states apart

- GIVEN the `pi` stream: 10 eligible paths, 8 checked, 1 ended in error and 1 cut off by
  `piMaxFiles`
- WHEN `summary.json` is built
- THEN eligible=10, selected=10, checked=8, not-selected=0, error=1,
  technical-skipped=1.

### Requirement: pi coverage counters reconcile

The counters MUST reconcile: `eligible` equals `selected` + `notSelected`; `selected` equals
`checked` + `error` + `technical-skipped`. A group not called because of `piMaxFiles`, and a
group above the `maxFileBytes` limit of the detector `pi`, MUST be counted as
`technical-skipped`. A path excluded at the read stage MUST NOT count as eligible for `pi`.

#### Scenario: Paths excluded at read are outside the pi counters

- GIVEN the `pi` stream; the repository has a text file, a binary file, a file larger
  than `maxFileBytes` and a symbolic link
- WHEN `summary.json` is built
- THEN eligible=1, selected=1, checked=1, not-selected=0, error=0,
  technical-skipped=0; the three excluded paths carry the state `technical-skip`
  with reason `file-excluded` and keep their skip reasons `binary`, `size` and
  `symlink`.

### Requirement: Groups excluded before the detectors

Excluded are the pseudo-groups with reason `size`, `binary` or `encoding` that a detector
with `scansSkipped` could check, and the files cut off before the detectors: `missing`,
`symlink`, `submodule`, `untracked` and read errors. With `pi` on, such a path MUST get the
state `technical-skip` with reason `file-excluded`, including when another stream found
something in it.

#### Scenario: A finding in an excluded file

- GIVEN the streams `oss` and `pi`; the `oss` stream found a secret in a binary file
- WHEN the run outcome is built
- THEN the file has verdict `flagged` with the `oss` finding, the `pi` state is
  `technical-skip` with reason `file-excluded`, and it is not counted in `eligible`.

### Requirement: An excluded path stays outside coverage

An excluded path MUST NOT be included in either `eligible` or `technical-skipped`; its general verdict,
skip reason and the findings of other streams MUST be preserved. The consumers are CLI `scan`
report writing, the central history and the report export from it, the viewer and
the dashboard. Scan progress (`done`, `pending`) MUST count the `pi` decision on an excluded
path as finished. The consumers are the CLI progress and the dashboard live progress.

#### Scenario: Progress finishes an excluded path

- GIVEN the `pi` stream and a repository of a text file and a binary file
- WHEN the scan is finished
- THEN progress contains done=2, total=2 and pending=0.

### Requirement: Bounded post-pass retry dispatch

Post-pass retry rounds MUST share the normal admission and per-stream concurrency bounds.
Only groups with failed, non-skipped streams are retried. Groups with the same failed
stream set MAY be packed within the normal detector packing budgets on the first retry.
Later rounds MUST retry each remaining group separately so one failing file cannot
hide findings in other files. Successful members and streams MUST NOT be rerun.
Pi keeps its per-file fallback contract.

#### Scenario: Parallel recovery of failed groups

- GIVEN several groups fail a stream that permits concurrent calls
- WHEN the post-pass retry round begins
- THEN calls use the configured stream limit without exceeding it, and successful streams are not called again.

#### Scenario: A retry pack contains failed members only

- GIVEN a batching stream fails some members, while other members succeed
- WHEN the post-pass retry round begins
- THEN only the failed members enter a new bounded pack.

#### Scenario: A persistent failure in a pack

- GIVEN one of eight files causes a server error in both the original pack and the first retry
- WHEN the second retry runs
- THEN the other seven files are checked individually and their findings are retained.

### Requirement: Retry deadline

After the deadline, even a retry waiting
for a stream slot MUST NOT start a new detector call. Calls already in flight
MAY finish during the grace period and their results MUST count.

#### Scenario: The deadline expires with queued retries

- GIVEN four calls are running and four more are waiting for a stream slot
- WHEN the deadline passes and the running calls succeed during grace
- THEN the four answers count and no waiting call starts.

### Requirement: Flushing post-pass retry results

The successful post-pass retry results MUST be flushed from the cache buffer before
runScan returns. The final flush MUST run sequentially after the already planned flushes.
Its failure MUST be reported with the safe code cache-flush-failed without the adapter's
original message.

#### Scenario: A successful retry is saved

- GIVEN a group first returns error, then checks successfully
- WHEN the next run opens a new cache instance with the same content and settings
- THEN the result is used without re-calling the detector.

#### Scenario: A write failure after retry

- GIVEN retry restored the group
- WHEN the final flush fails
- THEN the run reports cache-flush-failed.

### Requirement: Pi limit and stop after selection

The `piMaxFiles` limit SHALL apply to canonically sorted groups. In a stopped Pi-only run,
the synthetic first pass SHALL NOT turn groups that the real Pi pass never admitted into
processed files or completion events.

#### Scenario: The limit follows canonical order

- **WHEN** the limit is 1 and two groups are eligible
- **THEN** Pi checks the first group by canonical path, and the second counts as a technical skip

#### Scenario: A Pi-only stop

- **WHEN** the run is stopped before all groups are admitted into Pi
- **THEN** the un-admitted groups are absent from the result files and the completion events
