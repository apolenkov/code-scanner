# Security model

Source: [SECURITY.md](../../SECURITY.md) with its detail pages
([file boundaries](../security/security-file-boundaries.md),
[dashboard](../security/security-dashboard.md),
[finding access](../security/security-finding-access.md)) and the ADRs they cite.
Code Scanner is a data-loss-prevention audit tool, so it handles secrets and
personal data by design. This page states what counts as a vulnerability of the
tool itself and which mechanisms enforce each boundary.

## Reporting a vulnerability

Do not open a public issue. Send a private report through
[GitHub security advisories](https://github.com/apolenkov/code-scanner/security/advisories/new).
Include the version or commit, a minimal reproduction and a description of the
data that could have leaked.

## What counts as a vulnerability

- A secret or a personal name reaching a log, the cache, the central history or a
  report without `--reveal`. `--reveal` controls the content of the report; it is
  not permission to send anything elsewhere.
- File text sent to a service the operator did not select, or to an address other
  than the configured one.
- Reading files outside the Git-tracked set, including untracked or ignored files.
- Network traffic outside the egress list of the selected streams, or a server
  bound to a non-loopback interface.
- Shell injection through a custom command detector, or reading secrets from a configuration file (a custom detector names environment variables for its headers and never holds a secret value).

Findings in the scanned repository are the product working as intended, not a
defect of the tool.

## Egress and trust

By default only the local `oss` stream runs and no file text leaves the machine.
The selected `agw` and `pi` streams receive file contents, and an HTTP custom
detector receives `{path, text}`. The `pi` stream also sends the configured
internal domains in the same request to the same route: at most 50 values, and
only values shaped like a domain name. The list is part of the configuration hash
and of the resume fingerprint, so cached results never mix runs with different
hints.

A configuration file inside the scanned repository is untrusted. It cannot enable
external streams, cannot set the `pi` section or the batch options. Those come
from flags, the environment or a file passed with `--config` (ADR 0011, 0023).

## File read boundary

Before reading a tracked file the scanner checks that its real path stays inside
the repository, pins the file by device and inode (`lstat` on the canonical path)
and opens it with `O_NOFOLLOW`, comparing the inode of the open descriptor with
the pinned one. A swap of the file or a parent directory after the check changes
the inode and the file is skipped as missing (ADR 0003). The report server and the dashboard assets apply the same containment. They open the leaf with `O_NOFOLLOW` and `O_NONBLOCK`, compare the descriptor by device and inode, and check the canonical path again after the open, so a symlink or FIFO swapped in after canonicalization is rejected instead of followed.

A residual window remains: without `openat` or `RESOLVE_BENEATH` a swap that is
stable until the check and unchanged until the open cannot be told from normal
state. So do not scan or serve a tree that another program deliberately rewrites
during the run, and for an untrusted repository prefer the local stream
(`--streams oss`) over sending its contents to external detectors.

## Suppression and the baseline

The scanned repository is untrusted, so its author must not be able to hide
findings. The `oss` stream runs Gitleaks with `--ignore-gitleaks-allow` and never
honours a `.gitleaksignore` from the repository.

A baseline (`--write-baseline`, `--baseline`) is an allow-list of findings by
keyed hash. It changes only the exit code: the report stays complete. It does not suppress
check errors: those still give exit code 3. The file is
read as a bounded regular file (at most 4 MiB, no symlinks) and written atomically
with mode 0600. Each entry is an HMAC-SHA256 of the finding kind, the path and the
masked fragment, keyed by `CODESCAN_BASELINE_KEY` (at least 16 characters, a CI
secret). The key never enters the configuration, the request fingerprint, the
report, the history or any message, and without it the scan refuses to start with
baseline flags instead of falling back to an unkeyed hash. The baseline is a
multiset: each match consumes one entry, so one more finding with the same mask in the
same place is not hidden by an accepted one. The key covers the mask and not the
value: a secret replaced by another one with the same mask in the same file stays
suppressed, and all values of up to 8 characters share the mask `…`. A baseline built with another key
suppresses nothing. A baseline written at another `--mask-edge` width stops
matching values longer than 8 characters, because their keys depend on the
visible edges. Keep the key and the file apart, and review baseline changes in
a pull request as a change of policy.

## Dashboard and report server

- `ui` and `serve` listen on `127.0.0.1` only. Every route passes one guard for
  Host, Origin and an access token (random per launch, or `CODESCAN_UI_TOKEN`).
  `--no-auth` turns the token off on purpose, and then the routes that expose file
  context answer 403.
- The directory browser (`GET /api/fs`) is confined to the canonical home
  directory. Each requested path and each listed entry is checked with `realpath`
  on path-component boundaries. `..`, encoded traversal and symlinks out of the
  root give `403 outside-home`. The directories `.ssh`, `.gnupg`, `.aws` and
  `.code-scanner` are always excluded, including through links. The API returns
  names, paths and a `.git` flag only, and at most 2000 directories (ADR 0016).
- The line preview reads a window of lines from the blob of the scan's commit
  (`git cat-file blob`), never from the working tree. The path must be in that
  scan's manifest. Files of secret types (key stores, `.env`, credentials files and
  similar, from one server-side list) are refused with 422 and no text. Lines are
  capped at 400 code points, and control characters, bidi marks and zero-width
  characters are replaced by a visible marker without shifting the length. The
  decoded text must match the manifest hash, otherwise the answer is 409. Nothing is
  stored, and the response carries `Cache-Control: no-store` (ADR 0018).
- Every POST route and the stream availability probe require the header
  `X-Codescan-Request: 1`, and POST also requires a JSON content type, so a
  cross-site request cannot trigger them.
- The central history directory has mode 0700 and the SQLite files 0600. The queue
  of new scans stores only the allowed parameters, never configuration, environment,
  keys, URLs, findings or file contents, and clears them when a ticket ends.

## Child processes

Git, Gitleaks, `pi` and custom commands start with `spawn` and an argument array.
The one shell is `/bin/sh` around Gitleaks when it unpacks archives: it sets a file
size limit and runs the program with the arguments passed through unparsed. All of
them get an allowlisted environment, a timeout that ends in
`SIGKILL` and capped output. `pi` runs in an isolated temporary profile. Every Git call against the scanned repository pins `core.fsmonitor=false`, and `git status` also neutralizes repository-defined filter drivers and ignores submodules, so a hostile `.git/config` cannot run commands.
A custom command and its version probe run in the directory of the trusted config
file, not in the scanned repository.

## Archives and binary files

The `oss` stream hands every tracked file to Gitleaks, including binary ones, with
an archive depth of 2. Common archive types are unpacked, recognized as Gitleaks
does it: by the extension anywhere in the file name (`pack.zipx`,
`backup.zip.bak`). A plain text file under such a name (`app.browser.js`) is read
too, through a second copy whose name does not look like an archive. Several office
and package formats are checked after the private copy is renamed. Not covered: PDFs,
executables and libraries, fonts, raster images, archives nested deeper than 2, and
some zip-based containers. Archive contents are untrusted, so the first run with
unpacking has a hard 60 second limit and a per-file size limit, and the unpack
directory lives inside the private scan directory and goes away with it. If the
run times out or fails, the stream is repeated without unpacking, the report
carries an `oss-gitleaks-incomplete` diagnostic and every archive file is a check
error with that code (exit code 3). The same diagnostic appears,
with no repeat, when an archive is nested deeper than 2 (the outer archive is
then a check error with that code) or Gitleaks logs an error: the file the line
names is a check error with that code, and an unmappable line fails closed over
the run's archives. The [file boundaries](../security/security-file-boundaries.md) page
lists the exact limits and the residual disk risk.

## Handling reports

A report directory and `findings.db` are sensitive even when masked. Keep them
under owner-only permissions, do not commit them and do not share them. If a report
reveals a live key or password, revoke and replace it.
