# Changelog

## Unreleased

### Fixed

- `ui --config` stops before opening history if the configuration is invalid.
- Retries run concurrently within each stream limit. Only the first retry may
  batch files, and only if another round remains. The final retry checks each
  file separately so one failure cannot hide its neighbors.
- Folder progress excludes failed and skipped files. Portable reports explain
  file errors and name the same tool as the dashboard.
- Cached checks retain warnings. Git paths with invalid UTF-8 show the
  original folder and escape unreadable bytes as `\xNN`.
- Decorated and adjacent marks are detected again. The noun “confidentiality” is not a mark.
- An empty scan exits with code 3 under `--fail-on-skip`. Interrupting preflight
  with Ctrl+C exits with code 130.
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
- The UTF-8 check now samples the first 8 KiB for control characters. Logs
  with a few color escapes can pass, while files with more than 10% control
  characters in the sample are skipped for encoding.
- Projects refreshes the queue every 10 seconds. If a refresh fails, the
  active scan and Cancel buttons stay visible with a warning. Retrying a
  scan detail request after Stop no longer sends Stop again.
- The scan list removes duplicates across pages. Time estimates round up
  to the next hour at 60 minutes. Re-check keeps keyboard focus, and the
  catalog accepts uppercase G for navigation.
- History keeps the highest severity and confidence and the full line range
  when checks report the same finding. A successful recheck of a single
  skipped path no longer clears findings on other paths.
- When you add FIO or Gitleaks to an older scan and retry after a stop or
  failure, the first tool stays checked if history confirms its result.
- Report exports return HTTP 409 for an occupied destination and 422 for
  invalid scan metadata. The report viewer restores Files filters from the
  URL, and SARIF reports link to the scanner repository.

### Upgrade notes

- Pi now requires `pi.baseUrl` in the trusted `--config` file. Add the model
  address to the `pi` section (for example, `"baseUrl": "http://127.0.0.1:8080/v1"`
  for a local model), replacing the address with your approved endpoint.
  Preflight stops when it is missing.
- Relative `domainsFile`, `namesFile` and `out` paths in a file selected with
  `--config` now start in that file's directory. For example, if you run
  with `--config conf/scan.json`, change `conf/domains.txt` in that file to
  `domains.txt` to keep reading the same list. Check where reports will go.
  Relative paths on the command line still start in the launch directory.
- If an older retry already left a tool marked as waiting after both checks
  finished, start a new scan. The scanner cannot safely infer missing results
  from a partial record.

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
