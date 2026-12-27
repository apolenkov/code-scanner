# scan-orchestration Specification

## Purpose

This spec describes run orchestration: which files get scanned, encodings and size limits,
parallelism, masking, and merging of stream results.

Neighboring capabilities in the same domain: `scan-orchestration-packing`,
`scan-orchestration-pi`, `scan-orchestration-cache`.

## Requirements

### Requirement: Only Git-tracked files are scanned

The scanner MUST get the file list from `git ls-files -s` (or an equivalent command that
also returns the Git file mode) at the given path. Files outside the Git-tracked list
(untracked, ignored, `node_modules`, the report directory content) MUST NOT be scanned.
Symlinks (mode 120000) and gitlinks/submodules (mode 160000) MUST get verdict `skipped`
with reason `symlink`/`submodule`.

#### Scenario: An untracked file is not scanned

- GIVEN a repository with tracked `a.ts` and untracked `secret.env`
- WHEN a scan runs
- THEN `secret.env` is fully absent from the results.

#### Scenario: A submodule is skipped

- GIVEN a tracked gitlink (submodule) and a symlink
- WHEN scan
- THEN both get verdict `skipped` with the matching reason.

### Requirement: Encodings and size limits

A file MUST first be decoded as UTF-8; if that fails, a cp1251 decode attempt MUST follow.
If both attempts fail, the file gets the outcome `skipped` with reason `encoding`. Binary
files (a zero byte in the first 8 KiB) get `skipped(binary)`. Files above
`--max-file-bytes` are skipped by the `agw` and `pi` streams; Gitleaks handles them by its
own rules, and person names (FIO) are checked by a separate regex task.

#### Scenario: A cp1251 file with a person name

- GIVEN a tracked file in cp1251 containing the Cyrillic person name `Иванов И. И.`
  ("Ivanov I. I.")
- WHEN scan
- THEN the file is decoded to UTF-8, and a `person-name` finding appears in the
  result.

### Requirement: Control-character sampling

The UTF-8 control-character check MUST sample only the first 8 KiB of input, ignoring an
incomplete code point at the boundary. A sample with more than 10% control characters
(excluding tab, LF and CR) gets `skipped(encoding)`.

#### Scenario: An ANSI-colored log

- GIVEN a long UTF-8 log starting with an ANSI color escape and ordinary text
- WHEN scan
- THEN the sparse controls do not prevent decoding.

### Requirement: Identical files are checked once

Files with the same SHA-256 hash MUST be scanned once. The orchestrator MUST hash the
decoded text, so the same text in UTF-8 and in cp1251 forms one group. Findings MUST apply
to all paths of the group (`Finding.paths`) and MUST NOT depend on which group path came
first: every stream, gitleaks included, gets the same content for all paths of the group.

#### Scenario: A content duplicate

- GIVEN `a/x.ts` and `b/y.ts` are identical and contain a domain
- WHEN scan
- THEN the finding carries `paths:["a/x.ts","b/y.ts"]`, and the detector was called once.

#### Scenario: A duplicate in cp1251 and UTF-8

- GIVEN `a/notes.sql` in cp1251 and `b/notes.sql` in UTF-8 share one text carrying the
  trade-secret marking `Коммерческая тайна` ("trade secret")
- WHEN a scan with the `oss` stream
- THEN one `confidentiality-marker` finding with
  `paths:["a/notes.sql","b/notes.sql"]`, regardless of path order in the
  git-tracked set.

### Requirement: Bounded parallelism across streams

The orchestrator MUST bound the number of concurrent AGW HTTP requests (8 by default),
`pi` processes (8 by default) and regex worker threads (`min(cores-1, 4)`). A performance check MUST
measure processing speed and peak memory use; the limits must not be exceeded.

#### Scenario: The pi process cap holds

- GIVEN 100 files and `--pi-concurrency 4`
- WHEN scan
- THEN at most 4 pi processes run at once (from the spawn log).

### Requirement: A detector error does not stop the whole run

`DetectorResult.status:"error"` on a file MUST be recorded in the file verdict (`error`
with a diagnostic without content) and in `summary.json`; the run continues. Findings
handed back together with the error MUST be normalized and masked just as on success, and
enter the report; such a result MUST NOT be written to cache. A file retry that did
not finish checking MUST NOT remove the previous attempt's findings.

#### Scenario: A pi crash on one file

- GIVEN one file makes pi exit≠0
- WHEN scan
- THEN the file is `error`, the others are processed, and the run finished.

#### Scenario: An error together with findings

- **GIVEN** the detector returned an error and findings for a file
- **WHEN** scan
- **THEN** the findings are masked and in the report, the file is `error`, and no cache was written.

### Requirement: Stopped-attempt and cancellation errors

A stopped or skipped retry MUST keep the previous attempt's error on the file, even if that
attempt gave no findings. Cancelling the run or a stream MUST NOT drop findings already obtained
for a file: the stream gets status `skipped` without an error diagnostic, and the findings
stay in the report.

#### Scenario: A failed retry

- **GIVEN** the first attempt returned an error and findings, and the retry returned an error without findings
- **WHEN** scan with retries
- **THEN** the first attempt's findings are in the report.

#### Scenario: A skipped retry without findings

- **GIVEN** the first attempt returned an error without findings, and the retry returned `skipped`
- **WHEN** scan with retries
- **THEN** the file stays `error` with the first attempt's code.

#### Scenario: A cancellation after a finding

- **GIVEN** the detector got a finding for a file, and the run was cancelled before the file check ended
- **WHEN** scan finishes
- **THEN** the finding is in the report, the stream for the file is `skipped`, the file has no error, and no cache was written.

### Requirement: Stopping by signal and deadline

The run MUST support stopping: an external AbortSignal (manual) and a deadline with a grace
period. The stop controller MUST merge the sources into one signal (`AbortSignal.any`) and
pass it to every `detector.scan`; a manual abort interrupts in-flight calls at once, the
deadline — after `graceMs`. Once a stop reason is recorded, new groups MUST NOT be
dispatched — groups that never started stay unprocessed and are re-checked on resume.

#### Scenario: A deadline with a grace period

- GIVEN a run with deadline `at` and `graceMs`
- WHEN the deadline expires
- THEN new groups are not dispatched, after `graceMs` passes the in-flight
  calls get abort, and the run status is `stopped-deadline`.

### Requirement: No new pi calls after cancellation

Once cancellation is recorded, new `pi` calls MUST NOT run. The final status MUST reflect the
first reason: `completed` | `stopped-manual` | `stopped-deadline`.

#### Scenario: Cancellation before a pi call

- GIVEN the `pi` stream, a group is queued for a call
- WHEN global cancellation is recorded before the pi dispatch
- THEN the pi call for this group does not run; on resume the group is
  re-checked.

### Requirement: The read limit and the conflicting path mode

Reading an opened file MUST stop after `--max-file-bytes + 1` bytes; going over MUST give
`skipped(size)` without loading the rest of the file. If a path has several index stages (a
merge conflict) with different modes, the regular file mode MUST be used when any stage has
it; the actual type of the working object MUST be checked at read time, and real symlinks
and submodules in the working tree MUST still be skipped.

#### Scenario: The file grew after the size check

- GIVEN `stat` reports a size below the limit while the content exceeds it
- WHEN scan reads the file
- THEN at most `maxFileBytes + 1` bytes are read, and the outcome is `skipped(size)`.

#### Scenario: A symlink and regular-file conflict

- GIVEN the first stage of the path has mode 120000, the second 100644, and the working file is regular
- WHEN scan
- THEN the file content is read and scanned.

### Requirement: The run clock is a mandatory monotonic port

Consumers of `runScan` MUST pass the required port `ScanDeps.monotonicNow`, which returns
monotonic time in milliseconds. The application layer MUST measure the
`ScanOutcome.timings` metrics (`totalWallMs`, `piCallMs`) only through this port, without
touching the platform clock. The CLI application root MUST pass `() => performance.now()`.
The wall clock `ScanDeps.now` MUST stay a separate dependency for deadlines and
`ScanOutcome.durationMs`.

#### Scenario: Controlled run durations

- GIVEN the setup from `scan-timings.test.ts`: one file, only the `pi` stream, one
  test-detector call; the clock starts at zero and adds 10 ms at each read
- WHEN `runScan` runs the one-file scan
- THEN `timings.totalWallMs` and `timings.piCallMs` equal the values computed from the `monotonicNow` port; there is no `layaCallMs` key.

#### Scenario: An incomplete dependency build is rejected

- GIVEN a TypeScript consumer builds a `ScanDeps` without `monotonicNow`
- WHEN type checking runs
- THEN the missing required port is a compile error.
