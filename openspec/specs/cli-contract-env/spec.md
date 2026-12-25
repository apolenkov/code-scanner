# cli-contract-env Specification

## Purpose

This spec describes the working directory's `.env` file: trust, bounded reading and the ban on proxy hints. It was split out of `cli-contract`; the shared requirements for the area live there.

## Requirements

### Requirement: Trust in the working directory's `.env`

The `.env` of the current directory MAY be loaded before argument parsing, but keys that control
tool behavior or the runtime environment (`CODESCAN_*`, `CODE_SCANNER_*`,
`PI_CODING_AGENT_DIR`, `NO_PROXY`/`no_proxy` and the other proxy variables `HTTP_PROXY`,
`HTTPS_PROXY`, `ALL_PROXY`, the temporary-file directory `TMPDIR`/`TMP`/`TEMP`) MUST be ignored
when they come from the file, with a stderr warning: the directory may be a foreign repository.

#### Scenario: a foreign repository's `.env` does not steer the scanner

- GIVEN a repository contains a `.env` with `CODESCAN_HISTORY_PATH` and
  `AGW_API_KEY`
- WHEN `code-scanner scan .` runs from the repository root
- THEN `CODESCAN_HISTORY_PATH` is ignored with a warning, while
  `AGW_API_KEY` applies if it was not exported in the shell.

#### Scenario: `.env` does not disable TLS verification

- GIVEN a repository contains a `.env` with `NODE_TLS_REJECT_UNAUTHORIZED=0`
- WHEN `code-scanner scan .` runs from the repository root
- THEN the key is ignored with a warning, and certificate
  verification stays enabled.

#### Scenario: `.env` does not move the temporary directory

- GIVEN a repository contains a `.env` with a `TMPDIR` pointing at a foreign directory
- WHEN `code-scanner scan .` runs from the repository root
- THEN the key is ignored with a warning, and detector temporary copies are
  created in the directory from the shell environment.

### Requirement: Forbidden keys from the .env file

Keys that control tool behavior or the runtime environment: the home directory
`HOME`/`USERPROFILE`, the AGW address `AGW_BASE_URL` (it receives keys and file text; set only by
exporting), `NODE_*` case-insensitively, for example `NODE_TLS_REJECT_UNAUTHORIZED`, MUST be
ignored when they come from the file, with a stderr warning: the directory may be a foreign
repository. Variables that are already exported MUST NOT be overridden by the file.

#### Scenario: `.env` does not move the home directory

- GIVEN a repository contains a `.env` with a `HOME` (on Windows — `USERPROFILE`) pointing at a foreign directory
- WHEN `code-scanner scan .` runs from the repository root
- THEN the key is ignored with a warning, and the central history opens in the home directory from the shell environment.

### Requirement: git locale and bounded .env reading

The `LC_ALL`/`LANG` locale from the file is not blocked: git MUST run with `LC_ALL=C` so that
parsing its messages does not depend on the environment. `.env` MUST be read only as a regular
file (a symbolic link to a regular file is allowed) no larger than 1 MiB; a named pipe, a device or
an oversized file MUST be skipped as missing, and the run MUST NOT hang.

#### Scenario: `.env` is a named pipe

- GIVEN `.env` in the launch directory is a named pipe with no writer
- WHEN `code-scanner --help`
- THEN the help prints without waiting, `.env` is skipped.

### Requirement: Bounded reading of `.env`

`.env` MUST be read only as a regular file no larger than 1,048,576 bytes; a symbolic link to a
regular file is allowed. The type and size MUST be checked on the open descriptor; opening MUST
NOT block on a named pipe. The bound MUST hold while the file grows during reading; a short read
MUST NOT be treated as the end of file. The descriptor MUST be
closed under every outcome.

#### Scenario: an invalid `.env` is not loaded

- GIVEN `.env` is a named pipe with no writer, a link to such a pipe,
  or a regular file larger than 1,048,576 bytes
- WHEN `.env` loading runs
- THEN loading finishes without hanging and adds no environment
  variables.

#### Scenario: a link to a regular `.env` is loaded

- GIVEN `.env` is a symbolic link to a regular file of an allowed size
- WHEN `.env` loading runs
- THEN the values load while keeping the key filter and the
  priority of exported variables.

### Requirement: Ignoring a missing or rejected .env

A missing, unreadable or rejected file MUST be ignored without loading its values; the priority of
exported variables and the key filter stay in place.

#### Scenario: a broken .env does not block the run

- GIVEN `.env` is missing, larger than 1 MiB or not a regular file
- WHEN the CLI reads it at startup
- THEN there is no error, values from the file are not loaded, exported variables
  stay unchanged.

### Requirement: No proxy hints from .env

The `.env` of the current directory MUST NOT control the scanner's egress: the keys
`NO_PROXY`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` (in any case) MUST be
rejected and MUST land in the blocked-key list; the other
variables MUST apply under the previous rules (the shell wins over the file).

#### Scenario: proxy hints in the file

- GIVEN a `.env` with `HTTP_PROXY`, `https_proxy`, `ALL_PROXY`, `NO_PROXY` and one
  harmless key
- WHEN the file loads
- THEN all proxy keys are in the blocked list, the harmless key applies, and no
  proxy variables are set.
