# cli-contract Specification

## Purpose

This spec describes the code-scanner command-line contract: commands, flags, preflight environment checks and exit codes.

Neighboring capabilities in the same area: `cli-contract-config`, `cli-contract-env`, `cli-contract-run`, `cli-contract-baseline`, `cli-contract-release`.

## Requirements

### Requirement: Commands and exit codes

The CLI MUST provide `code-scanner scan <path>` — a run; and `code-scanner serve <report-dir>` —
report viewing. A CLI user and CI MUST get these codes from `scan`: `0` — neither unsuppressed
findings nor files with verdict `error`; `1` — there are unsuppressed findings; `2` —
an infrastructure error; `3` — the run finished, code `1` was not set, but at least one file got
verdict `error` (a read or detector error). If there are both findings and errors, the code MUST
be `1`.

#### Scenario: check error without findings → exit 3

- GIVEN checking one file failed with an error and there are no findings
- WHEN `scan`
- THEN exit code 3, the report is written, stderr shows the number of files with errors and the error code.

#### Scenario: findings and errors → exit 1

- GIVEN there is an unsuppressed finding and a file with an error
- WHEN `scan`
- THEN exit code 1, stderr has a line about the errors.

#### Scenario: all findings in the baseline but there is an error

- GIVEN all findings are suppressed by `--baseline` and there is a file with an error
- WHEN `scan`
- THEN exit code 3.

#### Scenario: previous behavior behind a flag

- GIVEN a file with an error and no unsuppressed findings
- WHEN `scan --allow-check-errors`
- THEN exit code 0.

### Requirement: The --no-fail and --allow-check-errors flags

`--no-fail` MUST disable only code `1`: when files have errors the code becomes `3`. The
`--allow-check-errors` flag MUST disable only code `3` and MUST be set only on the command line,
not in a configuration file. Codes `2` and signal-stop codes MUST have priority over `3`.

#### Scenario: each flag disables only its own exit code

- GIVEN a run where a file could not be checked and there are no findings
- WHEN `scan` runs with `--no-fail` or with `--allow-check-errors`
- THEN with `--no-fail` the exit code stays 3, with `--allow-check-errors` it is 0.

### Requirement: Exit code for a stop without a signal

A run stopped without a signal (a stop request from the dashboard, a deadline) MUST NOT give code
`0`: with no findings that set `1`, the user gets `3`, and neither `--no-fail` nor
`--allow-check-errors` disables that code.

```text
Exit-code choice for a finished run ("findings" means not suppressed by the baseline):
```

```text
| Findings | File errors | no flags | `--no-fail` | `--allow-check-errors` | both flags |
| -------- | ----------- | -------- | ----------- | ---------------------- | --------- |
| none     | none        | 0        | 0           | 0                      | 0         |
| some     | none        | 1        | 0           | 1                      | 0         |
| none     | some        | 3        | 3           | 0                      | 0         |
| some     | some        | 1        | 3           | 1                      | 0         |
```

```text
File skips (binary, size, encoding, stream limit, missing on disk and others) are not errors and do not change the code without `--fail-on-skip`: code `0` does not confirm that every file was read.
```

#### Scenario: stop from the dashboard

- **GIVEN** a running `scan` and a stop request from the dashboard
- **WHEN** the run finishes with status `stopped-manual` and no findings
- **THEN** exit code `3`.

#### Scenario: findings → exit 1

- GIVEN a run with ≥1 finding
- WHEN it finishes
- THEN exit code 1; with `--no-fail` and no file errors → 0.

#### Scenario: --no-fail does not hide errors

- GIVEN there is a finding and a file with an error
- WHEN `scan --no-fail`
- THEN exit code 3.

### Requirement: I/O errors and the per-file report

A missing permission or an I/O error while reading is an error, not a skip. Errors and skips for
individual files are listed in the report. When there are files with verdict `error`, `scan` MUST
write to stderr one line with their count and error codes, without file paths or contents, at any
exit code. Any unavailable detector with an explicitly enabled stream → preflight error (exit 2),
not a silent skip.

#### Scenario: clean → exit 0

- GIVEN all read files were checked with no errors and no findings
- WHEN it finishes
- THEN exit code 0.

#### Scenario: a skip is not an error

- GIVEN the repository has a binary file, no errors and no findings
- WHEN `scan`
- THEN exit code 0.

#### Scenario: a signal stop outweighs errors

- GIVEN a file with an error, the run stopped by SIGTERM
- WHEN it finishes
- THEN exit code 143.

### Requirement: Version and self-contained build

`code-scanner --version` MUST print the CLI package version and exit with code 0. The CLI build
MUST run after the dashboard and viewer builds and include their copies in `dist`; a missing built
UI MUST fail the CLI build rather than being skipped.

#### Scenario: printing the version

- GIVEN a built CLI
- WHEN `code-scanner --version`
- THEN stdout has the version from the CLI's `package.json` and exit 0.

#### Scenario: build without the UI

- GIVEN the dashboard is not built
- WHEN the dashboard copy step of the CLI build
- THEN the build fails with a message to build `@codescan/dashboard`.

### Requirement: Grammar of the scan summary line

The summary line `scan <status>: …` MUST use "finding" and "file" when the count is 1 and
"findings" and "files" when the count is 0 or greater than 1.

#### Scenario: one finding in one file

- GIVEN a scan completed with one finding in one file
- WHEN the CLI prints the summary line
- THEN the line starts with "scan completed: 1 finding in 1 file".

### Requirement: Grammar of the group count in CLI progress

In the completion-phase line the CLI MUST use "group" when the total number of groups is 1 and
"groups" when the count is 0 or greater than 1. The form MUST be determined by the total number of
groups, not by the number completed. The rule MUST apply in a terminal and when stdout is
redirected to a pipe.

#### Scenario: zero, one and two groups

- GIVEN processing of 0, 1 or 2 groups has completed
- WHEN the CLI prints the completion phase to a terminal or a pipe
- THEN the line contains "0/0 groups", "1/1 group" or "2/2 groups" respectively.

#### Scenario: the only group is not completed

- GIVEN the total number of groups is 1 and the completed count is 0
- WHEN the CLI prints the completion phase
- THEN the line contains "0/1 group".

### Requirement: Preflight check

Before scanning the following MUST be checked: presence of `gitleaks` and `pi` (for enabled
streams), the `AGW_API_KEY`/`AGW_USER_ID` env vars (agw), the `apiKeyEnv` variable from the `pi`
section (pi; without a full section the missing fields are named), the
validity of the slim profile, readability of the target git repository. Errors MUST be
understandable: they must name the tool to install or the variable to configure.

#### Scenario: gitleaks is missing

- GIVEN gitleaks is not available in PATH
- WHEN `code-scanner scan` with the oss stream
- THEN exit 2 and the message "install gitleaks (brew install gitleaks)".

### Requirement: Command-line flags

The CLI MUST support the flags: `--out`, `--streams agw,pi,oss`, `--domains-file`, `--names-file`,
`--max-file-bytes`, `--concurrency`, `--pi-concurrency`, `--pi-max-files`, `--pi-batch`,
`--no-pi-batch`, `--agw-concurrency`, `--no-cache`, `--reveal`, `--no-fail`. An unknown flag →
exit 2 with usage.

#### Scenario: unknown flag

- GIVEN `code-scanner scan . --bogus`
- WHEN arguments are parsed
- THEN exit 2 and usage in stderr.

#### Scenario: opting out of batching

- GIVEN `code-scanner scan . --no-pi-batch`
- WHEN detectors are built
- THEN the `pi` version has no suffix and `batching` is absent: the same
  identity as the old per-file mode; the same opt-out comes from `piBatch:false` in
  a trusted `--config`.

#### Scenario: conflicting batching flags

- GIVEN `code-scanner scan . --pi-batch --no-pi-batch`
- WHEN arguments are parsed
- THEN exit 2 and a message about mutually exclusive flags; the scan does not start.

### Requirement: Rejection of removed flags and streams

Removed flags and streams (ADR 0009) MUST be rejected with a dedicated error rather than the
generic unknown-flag help: `--pi-mode` and `--pi-triage-threshold` with any value, and `laya` in
the `--streams` list → exit 2 and a message that the flag or stream was removed, with its name and
a reference to ADR 0009. Silent ignoring MUST NOT be used: a run that asked for selective mode or the
classifier must not look like a normal full run.

#### Scenario: removed mode rejected explicitly

- GIVEN `code-scanner scan . --pi-mode triage` (the same for `--pi-mode full`
  and `--pi-triage-threshold 0.3`)
- WHEN arguments are parsed
- THEN exit 2 and the message "`--pi-mode` was removed (ADR 0009)"; the generic unknown-flag help
  is not printed.

#### Scenario: removed stream rejected explicitly

- GIVEN `code-scanner scan . --streams agw,pi,laya`
- WHEN arguments are parsed
- THEN exit 2 and a message that the `laya` stream was removed (ADR 0009); the scan does not
  start.

#### Scenario: batching is enabled by a flag

- GIVEN `code-scanner scan .` with no mode flags and no trusted
  `piBatch` (batching is on by default) or with an explicit
  `--pi-batch`
- WHEN detectors are built
- THEN the `pi` detector declares `batching` and version
  `pi@0.9.0:<modelId>+batch`; the explicit flag does not change behavior.

### Requirement: Port range

The `--port` flag of the `ui` and `serve` commands SHALL accept only decimal integers from 1 to
65535 (no `0x`, exponent, fractional part or whitespace). An out-of-range value SHALL give exit 2
and the message `--port must be in 1..65535`, not a socket bind error.

#### Scenario: port out of range

- **WHEN** `code-scanner ui --port 70000` is run
- **THEN** exit 2, the message contains "--port must be in 1..65535, got 70000", the server does not start

### Requirement: External check off by default

The default stream set SHALL be `oss`. The `agw` and `pi` streams and `http`-kind
`customDetectors` SHALL be enabled only explicitly. When the stream set contains no external
stream, the CLI SHALL print one line `external check disabled: …` to stderr, SHALL NOT make
network calls or run `pi`, and the exit code SHALL be determined by the findings.

#### Scenario: run with no configuration

- **WHEN** `code-scanner scan .` runs with an empty environment
- **THEN** only `oss` runs, stderr has the line `external check disabled: …`, there are no external calls

#### Scenario: explicit external stream

- **WHEN** `code-scanner scan . --streams oss,agw` runs without `AGW_BASE_URL`
- **THEN** preflight ends the run with code 2 and names `AGW_BASE_URL`

### Requirement: Strict skip mode

With the CLI-only flag `--fail-on-skip`, a scan MUST exit with code `3` if any stream skipped a file
or no file was fully checked, unless code `1` or `2` takes priority. Neither `--no-fail` nor
`--allow-check-errors` disables this rule. Without the flag, skips MUST NOT change the code.
For code `3` due to skips, stderr MUST list skip counts per stream on one line without paths.

#### Scenario: a skip in strict mode

- **GIVEN** a repository with a binary file and no findings
- **WHEN** `scan . --fail-on-skip`
- **THEN** exit code `3`; without the flag code `0`.

#### Scenario: findings take priority

- **GIVEN** a repository with a finding and a binary file
- **WHEN** `scan . --fail-on-skip`
- **THEN** code `1`, and with `--no-fail` code `3`.

#### Scenario: empty scan scope

- **GIVEN** a repository with no tracked files
- **WHEN** `scan . --fail-on-skip`
- **THEN** exit code `3` with a warning that no files were checked, or `0` without the flag.
