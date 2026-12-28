# detector-oss-rules-fio Specification

## Purpose

This spec describes person-name (FIO, Russian full-name) checking by regular expressions and the
person-name task deadline.
It is split out of `detector-oss-rules`; the shared domain requirements live there.

## Requirements

### Requirement: Person-name checking by regular expressions

In the `oss` stream the `person-name` check MUST run by regular expressions in a
`worker_threads` pool. The patterns look for `Фамилия И. О.` ("Surname F. P.": surname
with first-name and patronymic initials), `И. О. Фамилия` ("F. P. Surname") and
`Имя Фамилия` ("Name Surname") in the Cyrillic nominative case. A match on a pattern alone gets
`confidence:"low"`; a match with the list from `--names-file` gets `confidence:"high"`. A
list of frequent words that are not names MUST be applied.

#### Scenario: The roster raises confidence

- GIVEN `--names-file` contains `Петров Пётр Петрович` (Petrov Pyotr Petrovich) and the file
  contains `Петров П. П.` (Petrov P. P.)
- WHEN a scan runs
- THEN the `person-name` finding has `confidence:"high"`.

### Requirement: One rule set for in-process and worker name search

The in-process and worker scans SHALL share one pure rule implementation, using the supplied
patterns, stoplist and roster keys.

#### Scenario: Shared rule evaluation

- GIVEN the same text, patterns, stoplist and roster keys
- WHEN the in-process and worker scans evaluate the supplied rules
- THEN both use one pure rule implementation and return the same matches.

### Requirement: Name pattern complexity and worker_threads

The patterns MUST have bounded complexity and must not cause excessive backtracking during
search; a special fixture checks this. Processing MUST run in a `worker_threads` pool so it
does not block the Node.js main event loop.

#### Scenario: A hard input does not hang name search

- GIVEN a file with long repeated fragments
- WHEN the `oss` stream searches it for person names
- THEN the search finishes in bounded time and runs in `worker_threads`, not occupying
  the main event loop.

### Requirement: FIO task deadline and worker abort

Every person-name task in the pool MUST run under a composite signal: the external run abort ∪ the
per-task deadline `fioTaskTimeoutMs` (default 30_000 ms). An expired deadline MUST interrupt
the task — the pool terminates and recreates the worker — and the file MUST get
`oss-fio-timeout`; the run continues. An external abort during a task MUST give `skipped`
(the group is re-checked on resume), not `error`. An aborted task MUST NOT make the pool
unusable for later dispatches.

#### Scenario: A stuck FIO task does not hang the run

- GIVEN a person-name task over a file does not finish within `fioTaskTimeoutMs`
- WHEN the deadline expires
- THEN the file gets an `error` with the code `oss-fio-timeout`, the worker is terminated,
  and later files are processed.

#### Scenario: An external abort during a task

- GIVEN a task is running in the pool when an external stop signal fires
- WHEN the task is interrupted
- THEN the file result is `skipped`, not `error`.

### Requirement: Hyphenated surnames and scalable FIO positions

The person-name detector SHALL keep hyphenated surnames when matching the roster and SHALL compute finding positions without going through the full line list again for each finding. The worker thread SHALL honor the same contract.

#### Scenario: Confirmation and dense text

- **WHEN** the roster holds a hyphenated surname, or the file holds 60 thousand person-name lines within the size limit
- **THEN** the surname is confirmed with high confidence, and the detector finishes within the normal deadline with exact positions
