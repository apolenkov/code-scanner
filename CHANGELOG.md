# Changelog

## Unreleased

### Fixed

- Opening the history database while another process writes to it now waits up
  to 5 seconds instead of failing at once with `database is locked`.
- A malformed Pi answer with a long unterminated string no longer stalls the
  scan: its parsing time now grows linearly with the length.
- A config or baseline file replaced by another file between the check and the
  read is now rejected.
- The cache no longer creates a file through a dangling symbolic link in place
  of its `.gitignore`.
- An explicit `latest` or `unknown` route fingerprint no longer counts as pinned,
  so Pi results of such a run are not reused.
- The dashboard started with `--no-auth` requires the request marker for every
  path that reaches the live stream check.
- `pi.apiKeyEnv` no longer accepts the scanner's own `CODESCAN_*` variables.

## 0.4.0 — 2026-12-10

Tagged commit: `393a2aec76668d91f7009e78e6e01044aff8f0ac`.

### Changed

- The `oss` stream stages files that Gitleaks 8.30.1 skips by name under a
  readable name of up to 1 MiB, so their content is checked. This covers
  `package-lock.json`, `pnpm-lock.yaml`, `npm-shrinkwrap.json`, `deno.lock`,
  `yarn.lock`, `Pipfile.lock`, `poetry.lock`, `gradle.lockfile`,
  `gradlew`, `gradlew.bat`, `mvnw`, `mvnw.cmd`,
  `.mvn/wrapper/MavenWrapperDownloader.java`, `go.mod`, `go.sum`, `go.work`,
  `go.work.sum`, `*.gem`, `verification-metadata.xml` and
  `Database.refactorlog`, in any case and directory. Non-archive files over
  1 MiB keep their names.
- A Gitleaks `ERR` log line is now a check error (`oss-gitleaks-incomplete`)
  for the file the line names. A run with no findings exits with code `3`.
  A line that names no file, or a path that cannot be mapped, fails closed
  over every archive of the run, or over every file when the run has no
  archive. Other files do not receive that diagnostic.
- Pi stops between windows after an abort and keeps the token usage of the
  windows that already answered.
- Resume of a detector that depends on paths (`oss` with Gitleaks) reuses a
  stored result only when both the content and the paths of the group match.
  If another path with the same bytes joins the group, the group is checked
  again.
- A stopped Pi run added to a scan records the binary-file skips it already
  knows: `piStatus` is `technical-skip`, `piReason` is `file-excluded`, and
  the `pi` stream is `skipped`. A later run without Pi keeps the previous
  `checked` Pi state when reading the file fails.

### Fixed

- The dashboard no longer counts a file that could not be read as a pending
  retry for a stream that never received it. The file remains an error in
  coverage.

### Docs

- New release archives are signed by the `Release signature` GitHub Actions
  workflow with `cosign` in keyless mode: no owner login, long-lived key or
  secret is needed. `SECURITY.md` defines where the trusted signer identity and
  issuer live; [the release guide](docs/release/release.md) describes signing and verification.

### Upgrade notes

- The `oss` detector version is `0.5.1`: the first run after the upgrade
  does not reuse `oss` results cached by earlier versions.
- An `ERR` line from Gitleaks can make a run exit with code `3`;
  `--allow-check-errors` keeps check errors from setting the exit code.

## Earlier releases

The original notes for the releases before 0.4.0 are on GitHub:

- [0.3.1](https://github.com/apolenkov/code-scanner/releases/tag/v0.3.1)
- [0.3.0](https://github.com/apolenkov/code-scanner/releases/tag/v0.3.0)
- [0.2.0](https://github.com/apolenkov/code-scanner/releases/tag/v0.2.0)
- [0.1.1](https://github.com/apolenkov/code-scanner/releases/tag/v0.1.1)
- [0.1.0](https://github.com/apolenkov/code-scanner/releases/tag/v0.1.0)
