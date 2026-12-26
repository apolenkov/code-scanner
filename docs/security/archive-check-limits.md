# Binary files and archives: what gets checked

What the `oss` stream reads in binary files and archives, and where its boundary is.

## The binary-file and archive check boundary

The `oss` stream gives gitleaks every tracked file, binaries included, and runs it
with `--max-archive-depth 2`.

- Checked at nesting up to 2: zip, tar, tar.gz, tar.bz2, tar.xz, 7z, single
  gz/bz2/xz. An archive is recognized by an extension anywhere in the name
  (`pack.zipx`, `backup.zip.bak`), as gitleaks does. Plain text under such a name
  (`app.browser.js`, `build.target.json`) is also read: next to the copy under its
  own name there is a second copy whose name does not look like an archive.
- Checked after renaming a copy: `.docx`, `.xlsx`, `.pptx`, `.odt`, `.jar`, `.war`,
  `.whl`, `.nupkg` (as zip), `.tgz` (as tar.gz), plus `.bin`, `.pdb`, `.gltf`,
  `.svg` up to 1 MiB. Only the private copy's name changes, and the finding returns
  to the tracked path. Caveat: files with an `application`-type signature (PE/ELF/
  zip/gzip and similar, including any real `.dll`) gitleaks still skips regardless of
  the name; renaming only helps files without such a signature.
- Not checked: `.pdf`, `.exe`, `.dll`, fonts (`.woff`, `.woff2`, `.ttf`), raster
  images (`.png`, `.jpg`, `.gif`: the extension is in the gitleaks allowlist and no
  copy under another name is made; `.svg` is checked after renaming, see above);
  `.rar` (gitleaks 8.30.1 does not claim it, we did not test); archives deeper than
  2; non-archive files over 1 MiB with a gitleaks-allowlist extension; other
  zip containers without renaming (`.apk`, `.ear`, `.ods`, `.odp` and similar); a
  broken or encrypted docx/jar (not a zip) is silently skipped; content with a
  disallowed extension inside an archive.
- The limit and residual risk: the unpacking run works under `ulimit -f` — in `sh`
  on Linux (busybox ash, dash) that is 96 MiB per written file (measured 11.10.2026),
  in macOS `sh` (bash 3.2) 192 MiB; gitleaks processes up to 40 files at once; the
  estimate is up to 40 × N of disk space for simultaneously live temporary
  copies of nested archives
  (about 3.75 GiB at 96 MiB and 7.5 GiB at 192 MiB); on top of that, extra disk
  space is needed for
  source staging, the report and service files; the total size of the private
  directory is not capped by this limit. Verified in Linux arm64 containers (alpine
  with busybox ash and bookworm-slim with dash; alpine also under amd64 emulation):
  the archive tests, the `recall-v1` corpus, the `ulimit -f` wrapper; native x86_64
  and hosts with an old kernel and their own seccomp profile were not tested
  (`docs/development/scale-smoke.md`).
- The line number of a finding inside an archive refers to the file inside the
  archive, not to the archive itself; the entry name inside the archive never reaches
  the report (there is no `Finding` field for it), the report shows only the archive
  path.
- If the first unpacking run does not fit into 60 s (gitleaks has no limit on
  unpacked volume, a "bomb" is possible) or fails, the stream repeats without
  unpacking archives, and the report shows the `oss-gitleaks-incomplete` diagnostic.
  The same diagnostic appears when an archive deeper than 2 is met (the outer archive
  gets an error with this code, exit code `3`) or gitleaks logged an error (ERR
  level), for example a nested archive larger than the file size limit; details — in
  the [archive check boundary](security-file-boundaries.md#the-binary-file-and-archive-check-boundary).
