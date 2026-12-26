# Skips, archives and cache

Part of the [architecture](architecture.md): how files and results are handled.

## Skips and pseudo-groups

`size`/`binary`/`encoding` → pseudo-groups (empty text/sha256) — they reach
only detectors with `scansSkipped:true` (Gitleaks checks tracked files
separately). `symlink`/`submodule`/`missing` — skipped verdicts; `untracked`
never appear in results. `ENOENT` (sparse checkout, deleted between stat and
read) → `skipped(missing)`, classified by syscall code.

## The binary-file and archive check boundary

The `oss` stream hands gitleaks every tracked file, binaries included, and
runs it with `--max-archive-depth 2`.

- Checked at nesting up to 2: zip, tar, tar.gz, tar.bz2, tar.xz, 7z, single
  gz/bz2/xz. An archive is recognized by extension anywhere in the name
  (`pack.zipx`, `backup.zip.bak`), the way gitleaks does it. Ordinary text
  under such a name (`app.browser.js`, `build.target.json`) is still read:
  next to the copy under its own name sits a second copy whose name does not
  look like an archive.
- Checked after renaming the copy: `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`,
  `.war`, `.whl`, `.nupkg` (as zip), `.tgz` (as tar.gz), plus `.bin`, `.pdb`,
  `.gltf`, `.svg` up to 1 MiB. Only the private copy's name changes; the
  finding maps back to the tracked path. Caveat: files with an
  `application`-type signature (PE/ELF/zip/gzip and the like, including any
  real `.dll`) are still skipped by gitleaks regardless of name; renaming
  helps only files without such a signature.
- Not checked: `.pdf`, `.exe`, `.dll`, fonts (`.woff`, `.woff2`, `.ttf`),
  raster images (`.png`, `.jpg`, `.gif`: the extension is on the gitleaks
  allowlist and no copy under another name is made; `.svg` is checked after
  renaming, see above); `.rar` (gitleaks 8.30.1 does not claim it, we have
  not tested it); archives deeper than 2; non-archive files over 1 MiB with a
  gitleaks-allowlist extension; other zip containers without renaming
  (`.apk`, `.ear`, `.ods`, `.odp` and the like); a damaged or encrypted
  docx/jar (not a zip) is silently skipped; contents with a disallowed
  extension inside an archive.
- Limit and residual risk: the unpacking run goes under `ulimit -f` — in
  `sh` on Linux (busybox ash, dash) that is 96 MiB per written file (measured
  11.10.2026), in macOS `sh` (bash 3.2) 192 MiB; gitleaks handles up to 40
  files at once; the estimate is up to 40 × N of disk space for live
  temporary copies of nested archives at the same time (about 3.75 GiB at 96
  MiB and 7.5 GiB at 192 MiB); on top of that, extra disk space is needed for
  source staging, the report and service files; the private directory's total
  size is not bounded by this limit.
  Verified in Linux arm64 containers (alpine with busybox ash and
  bookworm-slim with dash; alpine also under amd64 emulation): archive tests,
  the `recall-v1` corpus, the `ulimit -f` wrapper; native x86_64 and hosts
  with an old kernel and their own seccomp profile are untested
  (`docs/development/scale-smoke.md`).
- The line number of a finding inside an archive refers to the file inside
  the archive, not the archive itself; the entry name inside the archive
  never reaches the report (`Finding` has no field for it), the report shows
  only the archive path.
- If the first unpacking run does not finish within 60 s (gitleaks has no cap
  on unpacked volume, a "bomb" is possible) or crashes, the stream retries
  without archive unpacking, the report gains an `oss-gitleaks-incomplete`
  diagnostic, and archive files get an error with that code (exit code `3`).
  The same diagnostic appears when an archive deeper than 2 is met (the outer
  archive gets an error with that code, exit code `3`) or gitleaks logs an
  error (ERR level), e.g. a nested archive larger than the file-size limit:
  the `oss-gitleaks-incomplete` error (and exit code `3`) goes to the file
  the log line names, and if the path cannot be matched — to all archives of
  the run; other files do not get it. Details in the
  [archive check boundary](../security/security-file-boundaries.md#the-binary-file-and-archive-check-boundary).

The private copy is built so that an `unpack` directory (`0700`) sits next to
the file tree: it serves as `TMPDIR` for gitleaks, so unpacked data is deleted
with the whole scan directory even if the process is killed; `TMPDIR` itself
does not bound volume. `ulimit -f` bounds each file gitleaks writes during an
unpacking run (`/bin/sh -c 'ulimit -f 196608 && exec "$@"'`, 96 or 192 MiB per
file: a 512-byte block in dash, busybox ash and POSIX-mode bash, 1024 bytes in
bash 3.2): gitleaks copies a nested archive into `TMPDIR` in full and deletes
it right after processing, a write past the limit fails with EFBIG, gitleaks
writes an ERR-level line `could not copy archive file`, skips the archive, and
exits with code 0 without a signal. The scanner is fail-safe: any ERR line in
the log (verified on gitleaks 8.30.1) gives the named file an
`oss-gitleaks-incomplete` error, and if the path cannot be matched — every
archive of the run; WRN lines about depth get their own separate diagnostic
and an outer-archive error. Gitleaks handles up to 40 files at once, one
temporary copy of a nested archive up to the per-file limit, so up to
40 × 96..192 MiB (about 3.75..7.5 GiB). On top of that, extra disk space is
needed for source staging, the report and service files; the private
directory's total size is not bounded by this limit. Details and residual risk — in the
[archive check boundary](../security/security-file-boundaries.md#the-binary-file-and-archive-check-boundary). A
finding path inside an archive (`a.zip!mid.zip!deep/p`) is matched to the
first prefix before a `!` that exists among the copy's files; the remainder is
kept as a nominal "inside archive" note at the adapter level and does not
reach `Finding` (the contract has no field for it).

## Cache and determinism

Key = sha256(content) + detectorVersion + configHash. For a detector whose
result also depends on names (`oss` with gitleaks: it does not read some of
the names), the paths of identical files are part of the key, so a copy or a
rename is re-checked. The cache stores **normalized masked** findings; a hit
re-derives paths/id from the current run's dedup group. `reveal` or
`cache.enabled:false` → a null-store inside `runScan` (the wiring cannot be
forgotten). Batched-flush errors do not interrupt the scan; a final-flush
error yields a fail-safe exit code unless an earlier primary error occurred.
The batched path (`batching`) writes and reads the cache under the same key
and by the same rule: a stream without a reusable result (Pi without
provenance pins) neither consults nor fills the store, so a second run
re-packs.

The order of findings/files is deterministic by ordinal string comparison;
id is sha256-16 of (path, kind, line, detector).
