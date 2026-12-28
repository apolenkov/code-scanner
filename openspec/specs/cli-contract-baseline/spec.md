# cli-contract-baseline Specification

## Purpose

This spec describes the findings baseline: writing, reading and its effect on the exit code. It was split out of `cli-contract`; the shared requirements for the area live there.

## Requirements

### Requirement: Findings baseline

`code-scanner scan` MUST accept `--write-baseline <file>` and `--baseline <file>`. The finding key
MUST be `HMAC-SHA256` (hex) of the finding kind, path and masked excerpt joined by a null byte,
per duplicate-group path, no line number. The secret MUST come only from the
`CODESCAN_BASELINE_KEY` environment variable (the process environment snapshot) and only when
`--baseline` or `--write-baseline` is given; without these flags no key is required and
`scan` behaves as before.

#### Scenario: write and apply

- GIVEN a repository with two findings
- WHEN `scan --write-baseline base.json`, then `scan --baseline base.json`
- THEN the second run finishes with code 0, the summary line reports two suppressed findings, the report contains both findings.

#### Scenario: without baseline flags

- GIVEN `CODESCAN_BASELINE_KEY` is not set
- WHEN `scan` runs without `--baseline` and `--write-baseline`
- THEN behavior is unchanged, the key is not required and not read.

#### Scenario: headersEnv names a tool variable

- GIVEN `customDetectors[].headersEnv` names `CODESCAN_BASELINE_KEY`
- WHEN `scan` reads the configuration
- THEN exit code 2, the message is "headersEnv must not reference CODESCAN_BASELINE_KEY".

### Requirement: Baseline key and file validation

The key and the baseline file MUST be validated before the history is opened and before the scan
starts: a key that is unset, empty, whitespace-only (surrounding spaces are not part of the key)
or shorter than 16 characters MUST give code 2 and a stderr message with the variable name, the
minimum length and the generation method (`openssl rand -hex 32`); falling back to unkeyed
`sha256` MUST NOT happen.

#### Scenario: values up to 8 characters

- GIVEN the baseline holds one finding whose value is 3 characters long (mask "…") and the same file and kind contain two such values
- WHEN `scan --baseline base.json`
- THEN one finding is suppressed, exit code 1.

#### Scenario: key not set

- GIVEN the environment has no `CODESCAN_BASELINE_KEY`, an empty value or only spaces
- WHEN `scan --baseline base.json` or `scan --write-baseline base.json`
- THEN exit code 2 before detectors start, stderr has the variable name, the 16-character minimum and `openssl rand -hex 32`, the file is not written, no fallback to `sha256` happens.

#### Scenario: key shorter than 16 characters

- GIVEN `CODESCAN_BASELINE_KEY` of 15 characters (after trimming surrounding spaces)
- WHEN `scan --baseline base.json` or `scan --write-baseline base.json`
- THEN exit code 2 before detectors start, the message does not contain the key value.

#### Scenario: key error before the history

- GIVEN no key, a short key or a version 1 file
- WHEN `scan --baseline base.json`
- THEN exit code 2, the central history is not opened and its lease is not taken.

### Requirement: No baseline key leakage

The key value MUST NOT end up in the scan configuration, the configuration hash, the request
fingerprint, the history, the report, `summary.json`, stdout, stderr or error texts, including
read and write errors of the file. The file MUST be a multiset: a key repeats as many times as
there are accepted findings with that key.

#### Scenario: new value with the same mask

- GIVEN the baseline holds one finding of kind X in file F with mask M
- WHEN another value with the same mask M appears in F and `scan --baseline base.json` runs
- THEN one of the two findings is suppressed, exit code 1.

#### Scenario: the key does not leak

- GIVEN a run with a key, including a failing read and write of the baseline file
- WHEN `scan --baseline` or `scan --write-baseline`
- THEN the key value appears in neither stdout, stderr, the report, the history nor the baseline file.

### Requirement: Key consumption when suppressing findings

Suppression MUST be decided once for the whole set of run findings: each match MUST consume one
key occurrence, and a finding MUST count as suppressed only if a remainder exists for the key of
each of its paths (occurrences are consumed only for a fully suppressed group). The same
suppression result MUST be used both for the summary line and for the exit code. Suppressed findings
MUST NOT affect exit code `1`, and the summary line MUST state the number of suppressed findings.

#### Scenario: a new finding is not suppressed

- GIVEN the baseline holds the keys of two findings and a third one was added to the repository
- WHEN `scan --baseline base.json`
- THEN exit code 1, two findings are suppressed.

### Requirement: Report immutability under a baseline

The report, `summary.json` and the history MUST NOT change because of a baseline. `--write-baseline`
MUST write only sorted keys (with repeats, the full set of run keys) in a file with mode 0600 and
MUST NOT contain finding texts or the masked excerpt. The format MUST be
`{"version":2,"keys":[…]}`; a file without repeats stays valid.

#### Scenario: in-place rotation

- GIVEN a suppressed finding and a value replaced by another with the same edges and length in the same file
- WHEN `scan --baseline base.json`
- THEN the finding stays suppressed (a known mask limitation).

#### Scenario: line shift

- GIVEN a suppressed finding and lines inserted above it
- WHEN `scan --baseline base.json`
- THEN the finding stays suppressed.

### Requirement: No baseline replacement without complete coverage

A requested baseline write MUST be refused when no eligible files were checked, a scan failed or
stopped, or a selected stream did not check every eligible file. Binary and size exclusions do not
block the write; print their count once. The existing file MUST keep its bytes;
a missing destination MUST stay absent. Refusal MUST explain the reason and return nonzero
regardless of permissive exit flags; a signal stop keeps its signal exit.

#### Scenario: Incomplete run cannot replace acceptance keys

- GIVEN an existing baseline or a missing baseline destination
- WHEN a scan stops, fails, cannot check an eligible file, or checks no eligible files and requests `--write-baseline`
- THEN the destination is unchanged or remains absent, the reason is printed, and the exit is nonzero.

#### Scenario: Verified clean run can write an empty baseline

- GIVEN every selected stream checked every eligible file successfully and found nothing
- WHEN the operator requests `--write-baseline`
- THEN the baseline has an empty key list and the exit is zero.

### Requirement: Rejection of version 1 baseline files

A version 1 file (unkeyed `sha256`) MUST be rejected with code 2 and the message "baseline file X is
version 1 (unkeyed sha256); rebuild it: run once with --write-baseline only (without --baseline);
needs CODESCAN_BASELINE_KEY"; an unknown version MUST be rejected with code 2 as an invalid file.

#### Scenario: version 1 file

- GIVEN `--baseline` points at a `{"version":1,"keys":[…]}` file
- WHEN `scan`
- THEN exit code 2 before detectors start, the message tells to rebuild the file via `--write-baseline` (`CODESCAN_BASELINE_KEY` is needed) and does not contain file contents.

### Requirement: Baseline file built with another key

A file built with another key MUST NOT differ from a baseline with an empty intersection: findings
are not suppressed, the exit code is determined by them (1), no error; if the baseline has keys,
findings exist and zero were suppressed, the CLI MUST write once to stderr "warning: 0 of N
baseline keys matched; was the baseline built with another CODESCAN_BASELINE_KEY?" and not change
the exit code. `.env` MUST NOT be a source of `CODESCAN_BASELINE_KEY` (its `CODESCAN_*` are
ignored).

#### Scenario: another key

- GIVEN the baseline was written with key A and `scan --baseline base.json` runs with key B
- WHEN there are findings that the baseline used to accept
- THEN none is suppressed ("0 findings suppressed by baseline"), exit code 1, stderr has one warning "0 of N baseline keys matched…".

### Requirement: headersEnv and baseline file restrictions

The `headersEnv` field of a custom detector MUST NOT reference variables prefixed with `CODESCAN_`
or `CODE_SCANNER_` (a configuration error, code 2). If the `--baseline` or `--write-baseline` file
(by `realpath`) lies inside the scanned directory, the CLI MUST print a warning to stderr (the file
author can hide findings; rebuild only in a trusted pipeline) and MUST NOT fail.

#### Scenario: baseline inside the scanned tree

- GIVEN `--baseline` (or `--write-baseline`) points at a file inside the scanned directory
- WHEN `scan`
- THEN stderr has a warning, the scan is not interrupted.

### Requirement: Bounded reading of the baseline file

The `--baseline` file MUST be read only as a regular file, not a symbolic link, no larger than
4 MiB; otherwise, as with invalid content, the CLI MUST exit with code 2 and the message
MUST NOT contain the file content.

#### Scenario: the file is not regular

- GIVEN `--baseline` points at a symbolic link, a FIFO or a file larger than 4 MiB
- WHEN `scan`
- THEN exit code 2, the message does not contain file content.

### Requirement: Baseline key at the run mask width

The baseline key MUST be computed from the excerpt at the run mask width. Under `--reveal` the raw
value is masked to the same width before the key is computed, so keys match those of a normal run
of the same width.

#### Scenario: one width

- GIVEN the baseline was written at `--mask-edge 0`
- WHEN `scan --baseline base.json --mask-edge 0`, including with `--reveal`
- THEN the accepted findings are suppressed.

### Requirement: Key independent of the mask width

For a value longer than 8 characters, a key written at one width MUST NOT match the key at another
width. A value of up to 8 characters masks to `…` at any width, so its key does not depend on the
width.

#### Scenario: a short value does not depend on the width

- GIVEN the baseline was written at width 2 with two findings: a 5-character value
  in file A and a 24-character value in file B
- WHEN `scan --baseline base.json --mask-edge 0`
- THEN the finding in A is suppressed, the finding in B is not, exit code 1, and there is
  no "0 of N baseline keys matched" warning because one key matched.

### Requirement: Warning about unmatched keys at a custom width

If no baseline key matched while findings exist, the old warning "0 of N baseline keys matched"
still applies; when the run width is not 2 the CLI MUST add a line naming `--mask-edge`. At width 2
the warning MUST stay as before.

#### Scenario: another width

- GIVEN the baseline was written at width 2, finding values are longer than 8 characters
- WHEN `scan --baseline base.json --mask-edge 0` with the same findings
- THEN none is suppressed, exit code 1, stderr has the warning "0 of N
  baseline keys matched" and a line about `--mask-edge`.

### Requirement: Key at zero mask width

At width 0 the key MUST distinguish the finding kind, the path and the value length (for values
longer than 8 characters).

#### Scenario: values of different length at width 0

- GIVEN the baseline accepts one finding of kind X in file F with a 24-character token
- WHEN the finding in F is replaced by a 30-character token and `scan --baseline` runs at width 0
- THEN the finding is not suppressed: the key distinguishes the length.
