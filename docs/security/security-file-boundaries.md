# File, archive and history-database read boundaries

The details behind the [SECURITY.md](../../SECURITY.md) policy: which files are read
and how the history database is checked.

## The file-read boundary

Before reading a tracked file, the scanner checks that its real path stays inside the
repository, then pins the file by `dev`+`inode` (`lstat` on the canonical path) and
opens it with `O_NOFOLLOW`, comparing the inode of the opened descriptor with the
pinned one. A swap of the parent directory or of the file itself after this check is
caught: the verified object changed its inode, and the file is skipped as deleted. When
serving the report (`serve`) and dashboard statics (`ui`), the canonical path is
containment-checked the same way, the file is opened with `O_NOFOLLOW`+`O_NONBLOCK`
(a swap to a symbolic link or FIFO after canonicalization is rejected, not followed),
the descriptor is verified by `dev`+`inode`, and after opening the path's canonicity is
rechecked — a parent-directory swap that survived until the recheck is rejected.

Residual window: a parent-directory swap that the check cannot tell apart from normal
activity cannot be ruled out completely — for the scanner it is a swap stable until the
check and unchanged until the open; for serving, a swap introduced after the first
canonicalization and rolled back before the recheck after the open. Without
`openat`/`RESOLVE_BENEATH` this window cannot be closed. So the rule stands: do not
scan a repository or serve a report from a tree another program deliberately changes
while you work, and do not send such an untrusted repository's content to external
detectors — for it, prefer a local run (`--streams oss`).

## The binary-file and archive check boundary

The `oss` stream gives gitleaks every tracked file, binaries included, and runs it with
`--max-archive-depth 2`.

- Checked at nesting up to 2: zip, tar, tar.gz, tar.bz2, tar.xz, 7z, single gz/bz2/xz.
- Checked after renaming a copy: `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`, `.war`,
  `.whl`, `.nupkg` (as zip), `.tgz` (as tar.gz), plus `.bin`, `.pdb`, `.gltf`, `.svg`
  up to 1 MiB. Only the private copy's name changes, and the finding returns to the
  tracked path. Caveat: files with an `application`-type signature (PE/ELF/zip/gzip
  and similar, including any real `.dll`) gitleaks still skips regardless of the name;
  renaming only helps files without such a signature.
- Not checked: `.pdf`, `.exe`, `.dll`, fonts (`.woff`, `.woff2`, `.ttf`), raster images
  (`.png`, `.jpg`, `.gif`: the extension is in the gitleaks allowlist and no copy under
  another name is made; `.svg` is checked after renaming, see above); `.rar` (gitleaks
  8.30.1 does not claim it, we did not test); archives deeper than 2; non-archive files
  over 1 MiB with a gitleaks-allowlist extension; other zip containers without renaming
  (`.apk`, `.ear`, `.ods`, `.odp` and similar); a broken or encrypted docx/jar (not a
  zip) is silently skipped; content with a disallowed extension inside an archive.
- The limit and residual risk: the unpacking run works under `ulimit -f` — in `sh` on
  Linux (busybox ash, dash) that is 96 MiB per written file (measured 11.10.2026), in
  macOS `sh` (bash 3.2) 192 MiB; gitleaks processes up to 40 files at once; the
  estimate is up to 40 × N of disk space for simultaneously live temporary copies of nested archives
  (about 3.75 GiB at 96 MiB and 7.5 GiB at 192 MiB); on top of that, extra disk
  space is needed for
  source staging, the report and service files; the total size of the private directory
  is not capped by this limit. Verified in Linux arm64 containers (alpine with busybox
  ash and bookworm-slim with dash; alpine also under amd64 emulation): the archive
  tests, the `recall-v1` corpus, the `ulimit -f` wrapper; native x86_64 and hosts with
  an old kernel and their own seccomp profile were not tested
  (`docs/development/scale-smoke.md`).
- The line number of a finding inside an archive refers to the file inside the archive,
  not to the archive itself; the entry name inside the archive never reaches the report
  (there is no `Finding` field for it), the report shows only the archive path.
- If the first unpacking run does not fit into 60 s (gitleaks has no limit on unpacked
  volume, a "bomb" is possible) or fails, the stream repeats without unpacking archives,
  and the report shows the `oss-gitleaks-incomplete` diagnostic. The same diagnostic
  appears when an archive deeper than 2 is met (the outer archive gets an error with
  this code, exit code `3`) or gitleaks logged an error (ERR level), for example a
  nested archive larger than the file size limit: the error goes to the file the log
  line names, and if the path cannot be attributed — to every archive of the run;
  details in the section on archive unpacking below.

Archive content is untrusted. Three measures work against an unpacking bomb:

- a hard 60 s scanner timeout on the first unpacking run (gitleaks' own `--timeout`
  stops silently with code 0 and looks like a clean scan), then a repeat without
  unpacking;
- a size limit on any file gitleaks writes: the unpacking run goes through the fixed
  `/bin/sh -c 'ulimit -f N && exec "$@"'` (the binary and arguments are passed as
  positional parameters and are not parsed by the shell; `exec` keeps the pid, the
  timeout's SIGKILL lands on gitleaks itself; `&&` prevents starting without the limit
  if setting it failed: the run fails and the repeat runs without unpacking; N is
  validated as a positive integer). N = 196608 blocks: a block is 512 bytes in dash,
  busybox ash and bash in POSIX mode (as `sh`) and 1024 bytes in bash 3.2 (`sh` on
  macOS), so 96 or 192 MiB, never below the 64 MiB report limit written by the same
  process;
- the child's `TMPDIR` inside the scan's private directory (`0700`, outside the checked
  tree): a killed process's residue is deleted along with it.

`TMPDIR` itself does not cap volume, it only gathers garbage in one place. Verified on
gitleaks 8.30.1 (small synthetics): gitleaks copies a nested archive whole into a
temporary file in `TMPDIR` and deletes it right after processing; when `ulimit -f` is
exceeded, writing fails with EFBIG, gitleaks logs an ERR-level line
`could not copy archive file`, skips that archive and exits with code 0, without a
signal (Go ignores SIGXFSZ). The scanner is fail-safe: any ERR-level line in the
gitleaks log gives the `oss-gitleaks-incomplete` error (a neutral reason "a nested
archive could not be unpacked (size limit or read error)"; for the copy line, a
size-limit reason) to the file it names, and to all archives of the run if the path
cannot be attributed; findings and results of the other files are kept, only the
affected files get the diagnostic; WRN lines give only their own separate diagnostic;
the depth line additionally makes the outer archive a check error.

Residual disk risk: gitleaks processes up to 40 files at once (an internal pool,
`gitleaks dir` has no thread-count flag), and each file may live with one nested-archive
copy of size up to N. The 40 × N estimate covers only simultaneously live temporary
copies of nested archives: about 3.75 GiB at 96 MiB and 7.5 GiB at 192 MiB. On top of
that, extra disk space is needed for source staging, the report and service files; the
total size of
the private directory is not capped by this limit. The directory is freed after the run.
The `ulimit -f` units depend on the shell; skip detection relies on the gitleaks 8.30.1
log format; only the 60 s timeout bounds memory and time. Entry names inside archives
never take part in path normalization: a `..` segment never matches the copy's file.

## The history-database preflight

The history opens only v12-schema databases and creates a new one in a missing or empty
file ([ADR 0028](../adr/0028-remove-classifier-gate-and-history-migrations.md)). The
check of dangerous path objects runs before SQLite reads anything, then the existing
database passes a write-free check; chmod applies only after the open plan is accepted.
Another schema version and a non-empty database without a version marker are rejected
without changing permissions, schema or rows. Move a rejected database (the central
`history.db` or `findings.db` from the `--out` directory) together with its `-wal` and
`-shm` files if they exist: the `-wal` may hold data not yet written to the main file.
