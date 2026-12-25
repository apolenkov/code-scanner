# detector-oss-rules-archives Specification

## Purpose

This spec describes gitleaks archive checking, unpack-bomb protection and unopened archives.
It is split out of `detector-oss-rules`; the shared domain requirements live there.

## Requirements

### Requirement: Archives in gitleaks and unpack-bomb protection

The `oss` detector MUST run gitleaks with `--max-archive-depth 2` if at least one file name
in the private copy looks like an archive: gitleaks checks the contents of zip, tar, tar.gz,
tar.bz2, tar.xz, 7z, single gz/bz2/xz, and nesting up to two levels deep. gitleaks has no
limit on the unpacked volume, and its own `--timeout` stops it silently with exit code 0.

#### Scenario: Unpacking starts only on archive names

- WHEN the `oss` stream runs gitleaks
- THEN if at least one file name looks like an archive, `--max-archive-depth 2` is passed
  with a 60 s limit, otherwise one plain run happens with no incompleteness mark.

### Requirement: Matching nested archive paths

A finding path of the form `a.zip!inner/p` or `a.zip!mid.zip!deep/p` MUST be matched to a
tracked path by the first prefix before a `!`, taken left to right, that exists among the
private copy files; the piece after the `!` MUST be kept as an "inside archive" note
(limited length, untrusted text) and MUST NOT change the finding path. A `..` segment in a
finding path MUST NOT produce a match.

#### Scenario: A finding in a zip inside a zip

- GIVEN gitleaks returned a finding for the path `a.zip!mid.zip!deep/p`, and `a.zip` is a
  tracked file
- WHEN the report is parsed
- THEN the finding is attributed to `a.zip`, and the "inside archive" note equals
  `mid.zip!deep/p`

### Requirement: Archive scan timeout and retry

If a private-copy file name looks like an archive, the first run MUST face the scanner's
hard 60 s timeout. If it is killed on timeout or fails (except a missing binary or
cancellation), the stream MUST retry over the same copy without opening archives, with the
usual 120 s timeout, and the result MUST carry `oss-gitleaks-incomplete` with a reason; existing
plain-file results MUST be preserved. A partial report and unpacked leftovers of the
killed run MUST be deleted before the retry.

#### Scenario: A stuck unpack does not cancel the plain-file check

- GIVEN the repository has a "bomb" archive and a plain file with a secret
- WHEN the gitleaks run with unpacking is killed on timeout
- THEN the stream retries the check without unpacking, the secret in the plain file is
  found, the result carries `oss-gitleaks-incomplete`, and the partial report of the first
  run is not used.

### Requirement: Archive nesting depth diagnostics

If gitleaks printed `skipping archive: exceeds max archive depth`, the result MUST be kept,
and the `oss-gitleaks-incomplete` diagnostic MUST say that archives deeper than 2 were not
checked. A run with unpacking MUST run under a size limit for any written file
(`ulimit -f` through a fixed `sh -c` with `&&`, the value is an integer above 0, not below
the report limit): gitleaks copies a nested archive whole into `TMPDIR`, and writing over
the limit fails without a signal and with exit code 0.

#### Scenario: An archive under the name pack.zipx

- GIVEN the repository's only archive is a zip with a secret named `pack.zipx` or
  `backup.zip.bak`
- WHEN a scan with the `oss` stream
- THEN the secret is found and attributed to that file

#### Scenario: A bomb archive does not zero the check

- GIVEN the first gitleaks run with `--max-archive-depth 2` did not finish within 60 s
- WHEN the stream retries without opening archives
- THEN the plain-file findings are present, and the result has the `oss-gitleaks-incomplete`
  diagnostic with the reason "archive scan exceeded 60 s; archives were not opened"

#### Scenario: An archive deeper than allowed

- GIVEN gitleaks output contains `skipping archive: exceeds max archive depth`
- WHEN the run finished successfully
- THEN the findings are kept and the `oss-gitleaks-incomplete` diagnostic
  "archive deeper than 2 not scanned" is added

#### Scenario: A nested archive larger than the file size limit

- GIVEN gitleaks output contains an ERR-level line (including `could not copy archive file`)
- WHEN the run exited with code 0
- THEN the findings are kept, no retry runs, and an `oss-gitleaks-incomplete` diagnostic
  without the archive name is added; a WRN line does not produce this diagnostic

### Requirement: ERR diagnostics in the gitleaks log

Any ERR-level line in the gitleaks log MUST produce the `oss-gitleaks-incomplete`
diagnostic while keeping the result (a neutral reason, "a nested archive could not be
unpacked (size limit or read error)"; for the `could not copy archive file` line the reason
is about the size limit); a WRN line about depth gives its own separate diagnostic and the
outer archive error. The disk peak is not limited to one copy: gitleaks processes up to 40
files at once.

#### Scenario: A gitleaks log error marks the check incomplete

- GIVEN gitleaks returned a result and wrote an `ERR`-level line
- WHEN the `oss` stream parses the log
- THEN the findings are kept, and the file named in the line gets `oss-gitleaks-incomplete`
  with a reason that contains no log text.

### Requirement: Detecting archive names

A file name looks like an archive if it contains, anywhere and ignoring case, `.zip`,
`.tar`, `.rar`, `.7z`, `.gz`, `.bz2`, `.xz`, `.zst`, `.br`, `.lz4`, `.s2`, `.sz` or `.zz`,
or it ends with `.tgz`, `.tbz`, `.tbz2`, `.txz`, `.tzst` or `.lz`: gitleaks reads such a
file only as an archive. If no file name in the private copy looks like an archive, one
plain run MUST happen without unpacking and without diagnostics. Cancelling the run MUST end
the launch without a retry.

#### Scenario: No archives in the private copy

- GIVEN no file name in the private copy looks like an archive
- WHEN a scan with the `oss` stream
- THEN one run happens without `--max-archive-depth`, with a 120 s timeout and no
  `oss-gitleaks-incomplete` diagnostic

#### Scenario: Cancellation during unpacking

- GIVEN the run is cancelled during the first gitleaks launch
- WHEN the launch ends with an error
- THEN no retry launch runs

### Requirement: An unopened archive does not count as checked

When gitleaks is retried without opening archives, the CLI user and CI MUST get an
`oss-gitleaks-incomplete` error for each archive file, together with what was already found.
Such a result MUST NOT be cached. The other files MUST stay checked.

#### Scenario: Unpacking failed

- **GIVEN** a repository with an archive and a plain file, the first gitleaks run killed on
  timeout, the retry successful
- **WHEN** scan
- **THEN** the archive is `error` with the code `oss-gitleaks-incomplete`, the plain file is
  checked, exit code `3` with no findings.

### Requirement: An archive deeper than the limit does not count as checked

The CLI user and CI MUST get an `oss-gitleaks-incomplete` error for an archive file in which
gitleaks skipped a nested archive because of the depth limit, together with what was already
found. Such a result MUST NOT be cached. The other files MUST stay as if nothing was
skipped. If a skip cannot be matched to a file, every archive file MUST get the error.

#### Scenario: Three nesting levels

- **GIVEN** a repository with an archive of three nested levels, an archive of one level and
  a plain file
- **WHEN** a scan with no findings
- **THEN** the first archive is `error` with the code `oss-gitleaks-incomplete`, the other
  files have no error, exit code `3`.

### Requirement: The ambiguous ! in a name

If, because of a `!` in a name, a skip line fits several files, each of them whose name
looks like an archive MUST get the error; the other archives MUST stay without an error.

#### Scenario: A ! in an archive name

- **GIVEN** a repository with the one-level archive `release.zip` and the three-level
  archive `release.zip!backup.zip`
- **WHEN** a scan with no findings
- **THEN** both archives are `error` with the code `oss-gitleaks-incomplete`, exit code `3`.

### Requirement: Cache entries from the old readable set are not used

When what `oss` hands to gitleaks changes, the `oss` detector version MUST change: a user
who updated the scanner must not get, from the cache or on resume, a `clean` conclusion that
an older version made about a file it never read.

#### Scenario: The same text after the update

- GIVEN an older version wrote `clean` to the cache for `app.browser.js` with a secret
- WHEN the new version checks the same repository with the same data directory
- THEN the secret is found
