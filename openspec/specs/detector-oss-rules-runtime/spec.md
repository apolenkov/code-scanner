# detector-oss-rules-runtime Specification

## Purpose

This spec describes running gitleaks: binary resolution, copying, temp directories and the
report size limit. It is split out of `detector-oss-rules`; the shared domain requirements
live there.

## Requirements

### Requirement: Hygiene of intermediate artifacts

The raw gitleaks JSON (the `Secret`, `Match` fields — plaintext) MUST be written to a temp
file with mode 0600 outside the scan tree, MUST be masked before finding normalization and
MUST be deleted after the run. Secret plaintext in `findings.json` or logs without
`--reveal` MUST NOT exist.

#### Scenario: A planted secret does not leak

- GIVEN a fixture file with the known secret `AKIA…`
- WHEN a scan runs without --reveal
- THEN after the run finishes, no file in report-dir and no temp file
  contains the secret value.

### Requirement: gitleaks binary resolution without the current directory

Resolving the gitleaks binary over `PATH` MUST skip empty segments and MUST NOT search the
current directory: a scan can start inside an untrusted checkout, where a planted
`./gitleaks` would be found, hashed and run as trusted. Non-empty segments MUST be
processed in `PATH` order, as before.

#### Scenario: PATH is empty

- GIVEN an empty `PATH`
- WHEN the binary is resolved
- THEN the result is a missing binary, and no file-system access for the name
  `gitleaks` happens

#### Scenario: An empty segment in the middle of PATH

- GIVEN a `PATH` like `:/usr/local/bin`
- WHEN the binary is resolved
- THEN the empty segment is skipped, and the non-empty one is handled as usual

### Requirement: Cleaning orphaned gitleaks temp directories

The scan temp directory MUST be created with the name `code-scanner-gitleaks-<pid>-<suffix>`,
where `<pid>` is the owning process id. Before creating its own directory, the `oss` stream
MUST delete, in the same system temp directory, orphaned directories of the exact shape
`code-scanner-gitleaks-[<pid>-]<6 characters>`.

#### Scenario: A directory of a killed process is deleted

- GIVEN tmpdir holds `code-scanner-gitleaks-<pid>-*` directories with a `report.json` whose process has ended, one younger and one older than an hour
- WHEN a new `oss` stream scan starts
- THEN both directories are deleted at once; a PID-less directory younger than an hour stayed

### Requirement: Only real directories are deleted

Cleanup MUST delete only a real directory (not a symbolic link) owned by the current user whose owning process is gone (`ESRCH`); the age of a dead process's directory does not matter, such a directory MUST be deleted at once. The exceptions — an old-format directory without `<pid>`, and an unregistered directory with the current process's PID older than an hour — MUST be deleted by the age rules below.

#### Scenario: A symbolic link and a foreign prefix are untouched

- GIVEN tmpdir holds a symlink with the prefix pointing at an old directory, and an old directory with a different prefix
- WHEN a new `oss` stream scan starts
- THEN the link and its target stayed, and the directory with the other prefix stayed

#### Scenario: A link inside an orphaned directory is not followed

- GIVEN an orphaned directory with a symbolic link to a file outside it
- WHEN a new `oss` stream scan starts
- THEN the directory is deleted, and the file outside it is intact

### Requirement: Live process directories are kept

A directory of a live process, including a suspended one, MUST be kept regardless of age; for the current process, the directory of a running scan counts as live, and an unregistered directory with the current process's PID MUST be deleted only if it was not modified for over an hour (protection for the window between creation and registration). An old-format directory without `<pid>` MUST be deleted by age only (not modified for over an hour). Other entries MUST NOT be touched.

#### Scenario: A live process directory is not deleted

- GIVEN a directory older than an hour whose name carries the PID of a running process
- WHEN a new `oss` stream scan starts
- THEN the directory stayed, and the scan continues

### Requirement: Directory cleanup failure diagnostics

A delete failure MUST NOT interrupt the scan and MUST be reported by the
`oss-gitleaks-cleanup` diagnostic with fixed neutral text without paths.

#### Scenario: A delete failure does not break the scan

- GIVEN an orphaned directory that cannot be deleted
- WHEN a new `oss` stream scan starts
- THEN the scan finishes with its own result and the `oss-gitleaks-cleanup` diagnostic

### Requirement: Copying for gitleaks does not block the event loop

Copying tracked files into the gitleaks private directory MUST use the asynchronous file
system with a bounded number of concurrent copies and MUST NOT hold the event loop for the
whole stage. Each path prefix directory SHOULD be checked for being a symlink at most once
per run. Paths that match after case folding and NFC normalization MUST be processed in list order: the first
wins, the rest count as collisions.

#### Scenario: Cancellation during copying

- GIVEN an `oss` run with hundreds of tracked files
- WHEN the run is cancelled during copying
- THEN gitleaks is not started, and the result contains an `oss-gitleaks-staging` error
- AND the private directory is deleted, and nothing appears in it after the call returns.

### Requirement: Copying stops on cancellation

Run cancellation MUST stop copying between files, and the call MUST return only after the
already started copies finish, so that deleting the private directory leaves no late writes.
The copy safety checks (symlinks, escaping the root, `O_EXCL`, mode 0600, size limit) MUST
stay.

#### Scenario: A directory twin at the ancestor level

- GIVEN `Dir/sub/a.txt` and `dir/b.txt` were copied, and gitleaks reported `dir/b.txt` under
  the `Dir` directory
- WHEN the report is matched
- THEN the findings are attributed to `dir/b.txt`.

### Requirement: Case and NFC collisions when copying

A path whose copy target is taken by a case or NFC twin (a file in place of the needed
directory, or a directory in place of a file, `EEXIST` and `ENOTDIR` errors when creating
the target) MUST be skipped and land in the collisions; such a collision MUST NOT break the
`oss` stream.

#### Scenario: A file and its twin directory

- GIVEN the gitleaks tree already has the twin file `Docs` in place of the `docs` directory
- WHEN the path `docs/sub/readme.md` is copied
- THEN the path is recorded in the collisions, the other files are copied, and the stream
  did not fail.

### Requirement: Case-insensitive finding matching

When copied paths have at least one ancestor directory (at any depth) written in a different
case, findings from the gitleaks report MUST be matched to them by the name folded by case
and NFC, and MUST NOT be dropped silently. If several copied paths match a folded name, the
findings MUST NOT be attributed to any of them, and the run MUST carry the
`oss-gitleaks-stage-collision` diagnostic.

#### Scenario: Case-twin directories in the report

- GIVEN `Dir/a.txt` and `dir/b.txt` were copied, and gitleaks reported both files under the
  `Dir` directory
- WHEN the report is matched
- THEN both paths have findings.

#### Scenario: An ambiguous twin

- GIVEN `Dir/x.txt` and `dir/x.txt` were copied, and the report has `DIR/x.txt`
- WHEN the report is matched
- THEN the findings are attributed to neither path, and the `oss-gitleaks-stage-collision`
  diagnostic is present.

### Requirement: gitleaks report size limit

A gitleaks report larger than 64 MiB MUST be rejected before reading, with the typed error `oss-gitleaks-report-parse`; it MUST NOT be read into memory whole and MUST NOT be parsed as JSON.

The size and content of the report MUST be read through one descriptor (open, fstat, bounded read): a report that grew after fstat MUST be rejected with the same error.

#### Scenario: A report over the limit

- GIVEN gitleaks wrote a syntactically valid report larger than 64 MiB
- WHEN the detector reads the report
- THEN the result is an `oss-gitleaks-report-parse` error, not a successful scan.

#### Scenario: The report grows after the size check

- GIVEN the report size by fstat is within limits, but reading through the same descriptor returned more bytes
- WHEN the detector reads the report
- THEN the result is an `oss-gitleaks-report-parse` error.

### Requirement: The gitleaks unpack directory lives inside the scan's private directory

The gitleaks child process MUST receive a `TMPDIR` pointing to an `unpack` directory with
mode `0700` inside the scan's private directory, next to the tree of checked files (not
inside it: unpacked content is not checked again). The rest of the process environment MUST
stay an allowlist. Leftovers of a killed process MUST be deleted together with the private
directory. The `TMPDIR` itself does not bound volume: the file size limit does (see above).

#### Scenario: Leftovers of a killed process

- GIVEN gitleaks was killed on timeout and left `gitleaks-archive-*` files in `TMPDIR`
- WHEN the scan finishes
- THEN the scan's private directory is deleted with all its content
