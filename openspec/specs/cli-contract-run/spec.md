# cli-contract-run Specification

## Purpose

This spec describes how a run behaves on the command line: observability, stopping by signal, the report directory boundary, warnings and hints. It was split out of `cli-contract`; the shared requirements for the area live there.

## Requirements

### Requirement: Safe observability

Stdout — scan progress and the final summary; stderr — warnings, including
about writing revealed fragments under `--reveal`. Logs MUST NOT contain
file text, secret values, keys or a mapping. A failed preflight message
MUST name only the origin of the checked endpoint: the configured URL is untrusted input, and a
query or fragment planted in it MUST NOT end up in diagnostics.

#### Scenario: output failure during a scan

- WHEN stdout or stderr fails before a stop signal
- THEN the CLI MUST record infrastructure failure (exit 2), allow report writing and
  history cleanup to finish and preserve the exit code of a subsequent stop signal.

#### Scenario: logs are clean

- GIVEN a run over a fixture with a planted secret
- WHEN stdout/stderr are analyzed
- THEN the secret value and env-key values are absent.

#### Scenario: check failure detail does not carry the query

- GIVEN an AGW or custom endpoint check is configured with a URL that has a
  planted query and the check failed
- WHEN the preflight message is read
- THEN it contains the origin but no query or fragment.

#### Scenario: an AGW health check fails

- GIVEN the AGW health check returns an HTTP failure or cannot reach the endpoint
- WHEN the preflight message is read
- THEN it names the endpoint origin and the HTTP status if known, otherwise unreachable;
  it never contains arbitrary transport details or the endpoint path.

### Requirement: Stopping `ui` by signal

The `ui` command MUST, on SIGINT, SIGTERM or SIGHUP (a closed terminal or ssh session), interrupt
all jobs it started, wait (bounded) for the final cache flush, the end of history writing and the
release of the lease, then close the server and the history store. A repeated signal MUST
end the process immediately, but MUST first synchronously delete the gitleaks temporary
directories created by this process (they hold an unredacted report).

#### Scenario: signal during a dashboard scan

- GIVEN `ui` is running and performing a scan
- WHEN the process receives SIGINT
- THEN the job is stopped, the lease is released, the server is closed

#### Scenario: a repeated signal deletes temporary directories

- GIVEN `ui` is stopping after the first signal and the scan still holds a gitleaks temporary directory
- WHEN the process receives a second signal
- THEN the directory is deleted synchronously, then the process ends with code 130

### Requirement: Errors of stop-by-signal steps

An error in one stop step MUST NOT cancel the others: an exception from the cache-flush handler or
connection close does not replace the normal-exit check and does not block releasing the lease.
Write errors to stdout and stderr (EPIPE, EIO) after the first signal MUST be ignored.

#### Scenario: a job-stop failure does not block closing the server and history

- GIVEN `code-scanner ui` is running and stopping its jobs fails
- WHEN the process receives the first SIGINT, SIGTERM or SIGHUP
- THEN stderr has a line `ui shutdown error: …`, and the server and the history store still
  close.

### Requirement: Report directory boundary

The report directory (`--out` or the default directory) MUST be outside the scan target in both
directions: it MUST NOT equal the target, MUST NOT lie inside it and MUST NOT be its ancestor. The
intersection MUST be checked on canonical paths (realpath) twice — before creating the directory
and again after `mkdir`, so that swapping an ancestor between the checks does not bypass the
boundary.

#### Scenario: an ancestor directory is rejected

- GIVEN the scan target `<root>/repo` and `--out <root>` (an ancestor of the target)
- WHEN the scan starts
- THEN the error "report directory must be outside the scan target", exit 2,
  the report directory is not created, the run does not report "0 findings in 0 files"

#### Scenario: a nested directory and the target itself are rejected

- GIVEN `--out` equals the target or lies inside it
- WHEN the scan starts
- THEN the boundary error, exit 2 (behavior kept)

#### Scenario: a UI export into an ancestor of the target is rejected

- GIVEN a report export request with an `outDir` that canonicalizes into an ancestor of the target
- WHEN the request is executed
- THEN `invalid-request`, no report files are created

### Requirement: Report directory overlapping the target

Breaking the report directory boundary MUST end the run with an infrastructure error (exit 2)
before the report directory is created and MUST NOT lead to a run with an empty file set. The
report directory boundary MUST apply to the UI report export.

#### Scenario: --out inside the target ends the run before creating the directory

- WHEN `scan` starts with `--out` inside the scanned repository or in its ancestor
- THEN exit code 2, "report directory must be outside the scan target" in stderr,
  the report directory is not created and no files are scanned.

### Requirement: Warning about a stale full pi scan

With `pi.pinFromEndpoint` (the pin accepted from endpoint data) the scanner MUST store the date of
the last successful `--no-cache` run in the data directory (next to the history, a file with mode
0600; it does not write to the cache). Preflight MUST print exactly one warning line if the mark is
missing, unreadable, or more than 35 days old; the line MUST NOT contain pin values, keys or
addresses.

#### Scenario: the mark is missing or older than 35 days

- GIVEN `pi.pinFromEndpoint: true`, the pin is accepted, the mark is missing or
  36 days old
- WHEN `code-scanner scan .`
- THEN preflight prints one line `pi pins: no full scan with --no-cache
in the last 35 days ...`; the scan proceeds as usual.

#### Scenario: a successful no-cache run sets the mark

- GIVEN `pi.pinFromEndpoint: true`, the pin is accepted, `--no-cache`
- WHEN the run finishes without an error
- THEN the run date is written; a corrupted mark file reads as "no mark".

### Requirement: Warning about a stale Pi scan

The warning MUST NOT change the exit code, block the scan or start it. Without a pin from the
endpoint no mark is written and no line is printed.

#### Scenario: the mark is fresh

- GIVEN the mark is no older than 35 days
- WHEN `code-scanner scan .`
- THEN there is no line.

### Requirement: Mark only for a successful full run

The CLI MUST update the date of the full endpoint-pinned Pi scan without the cache only at terminal
status `completed`. Any stopped run MUST keep the previous date, even if a partial report was
written successfully.

#### Scenario: Manual stop of a full run

- GIVEN endpoint pins and the cache off
- WHEN SIGINT stops the run before all groups finish
- THEN the last-successful-full-run date does not change.

#### Scenario: Full run completed

- GIVEN endpoint pins and the cache off
- WHEN all groups are finished and status is `completed`
- THEN the full-run date updates.

### Requirement: Local-run hint when enterprise streams fail

When preflight finds a problem in the external stream `agw` or `pi` (no address, no key, no
`pi`, the address unreachable), the CLI SHALL print one `hint:` line to stderr after the errors
that a run without external services is possible via `--streams oss`. The hint SHALL be passed
separately from the preflight error list and SHALL NOT enter dashboard stream reasons.

#### Scenario: No enterprise keys

- **WHEN** the `agw,pi` streams run without `AGW_API_KEY`, `AGW_USER_ID` and the pi key variable
- **THEN** exit 2, each variable is named, and the `--streams oss` hint is printed exactly once as the last line

#### Scenario: No pi

- **WHEN** the `pi` stream is on and `pi` is missing from PATH
- **THEN** the message names the package and `ONBOARDING.md`, and also suggests `--streams oss`

#### Scenario: External stream without an address

- **WHEN** the `agw,oss` streams run without `AGW_BASE_URL`
- **THEN** the CLI exits with code 2 and prints the `hint:` line about `--streams oss` after the errors

### Requirement: Message about a missing Pi

The message about a missing `pi` SHALL name the package `@earendil-works/pi-coding-agent` and
point to `ONBOARDING.md` for details. For an `oss`-only run the hint SHALL NOT be printed.

#### Scenario: the pi install hint names the package

- GIVEN a trusted `--config` has a full `pi` section (`providerId`, `apiKeyEnv`,
  `modelId`, `baseUrl`) and the `pi` command is not installed
- WHEN the `pi` stream is selected
- THEN preflight names the package `@earendil-works/pi-coding-agent` and
  `ONBOARDING.md`; with `--streams oss` this message is absent.

### Requirement: Central history and lock diagnostics

When `scan` cannot open the central history or take the run lock, the CLI SHALL print to stderr the
path to the history database (it also stores the lock), the reason and the action; the exit code
stays 2. The reason SHALL be the first line of the original error, length-bounded, without the
content of scanned files. For a busy lock the lease expiry after a crash SHALL be named; for an
unavailable history — the `CODESCAN_HISTORY_PATH` variable.

#### Scenario: History unavailable

- **WHEN** the parent of the history file is not a directory
- **THEN** exit 2, the message contains the database path, a `reason:` line with the original reason and the hint about `CODESCAN_HISTORY_PATH`

#### Scenario: Another scan holds the lock

- **WHEN** another process holds the run lock
- **THEN** exit 2, the message contains the database path, the lease expiry (45 s) and the hint about `CODESCAN_HISTORY_PATH`

### Requirement: Stopping `scan` by signal

The `scan` command SHALL handle SIGINT, SIGTERM and SIGHUP (a closed terminal or ssh session)
identically.

#### Scenario: any of the three signals interrupts the scan identically

- GIVEN a `scan` is running and writing history
- WHEN the process receives the first SIGINT, SIGTERM or SIGHUP
- THEN the scan is interrupted, its status in the history is `stopped-manual`, and the exit code is
  128 plus the signal number.

### Requirement: Normal scan stop by signal

The first signal SHALL interrupt the scan normally: detector temporary directories are deleted by
the regular cleanup, and the stop status matches an interrupt by Ctrl+C. A scan stopped by a signal
SHALL end with a non-zero code following the 128+N convention: 129 for SIGHUP, 130 for SIGINT and
143 for SIGTERM (a start error with code 2 is kept), so a CI check does not take a half-scanned
repository for a clean one.

#### Scenario: SIGTERM stops the scan

- **WHEN** a running `scan` receives SIGTERM
- **THEN** the scan stops the same way as by SIGINT, temporary directories are deleted normally, handlers are removed, exit code 143 (by SIGINT — 130)

#### Scenario: SIGHUP stops the scan

- **WHEN** a running `scan` receives SIGHUP (the terminal was closed)
- **THEN** the scan stops the same way as by SIGINT, temporary directories are deleted normally, handlers are removed, exit code 129

### Requirement: A repeated signal during stopping

A repeated signal that arrives before stopping finishes SHALL end the process with code 130
immediately, but SHALL first synchronously delete the temporary directories with unredacted
findings created by this process. Signal handlers SHALL be removed when `scan` finishes. Write errors to
stdout and stderr (EPIPE, EIO) after the first signal SHALL be ignored: a closed terminal or pipe
does not replace the stop code with zero or a crash.

#### Scenario: Repeated signal while stopping

- **WHEN** `scan` is already stopping after the first signal and receives another SIGINT, SIGTERM or SIGHUP
- **THEN** this process's gitleaks temporary directories are deleted synchronously, the process ends with code 130

#### Scenario: closed pipe after a signal

- **WHEN** after the first stop signal a write to stdout or stderr fails with EPIPE or EIO
- **THEN** the output is dropped, and the stop runs through to the 128+N code
