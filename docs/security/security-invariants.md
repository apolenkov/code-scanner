# Security invariants

Part of the [architecture](../architecture/architecture.md): a checklist for review.

## Security invariants (review checklist)

- When adding a stream, the source scan's fingerprint is verified before the new
  stream set is resolved. Egress settings and trusted pins go through the standard
  preflight.
- The E2E residue witness reads only directory names in its own run directory
  `cs-e2e-run-*` (which is also the Vitest `TMPDIR`) and in directly nested
  `codescan-test-root-*/tmp`; the rest of the system tmpdir, including other runs, is
  not read; symbolic links are excluded by entry type and arbitrary trees are not
  walked.
- Regular findings are masked before being written to the cache, history and report.
  `--reveal` exposes excerpts only in the report directory; SARIF and the remediation
  plan mask them separately, with the same edge width as the scan (`--mask-edge`, 2 by
  default). A non-default width enters the settings hash: caches and resume entries of
  different widths never mix.
- `--reveal` → a null cache store; diagnostic messages are capped (300 chars); logs
  carry no content/keys/mapping.
- Internal domains in the Pi request: the hint line takes only normalized
  domain-name-shaped values (letters, digits, hyphen, at least two labels, not an IP),
  at most 50; the line sits before the first file marker, file text cannot fake it.
  The domains are part of `configHash`, and the detector version (`pi@0.9.0`) changes
  with the skills, so the cache and resume never mix results of different hints. The
  `scan` warning names only the counts of dropped and truncated values.
- Pi windows: a file whose token estimate exceeds `piWindowTokens` (48,000 by
  default; trusted `--config`, enters `configHash` when set explicitly) is split by
  lines into non-overlapping windows inside one group `scan()` call — the
  `--pi-concurrency` semaphore still caps the number of `pi` processes. Line numbering
  in a window is absolute, and excerpts are verified against the full file text. Any
  window failing is a file error (fail-closed), the remaining windows are not called,
  and findings from checked windows stay; the file carries the `pi-windowed`
  diagnostic (the window count is in the detector result, adapter messages are not
  copied into the report). A provider response about context overflow is recognized by
  a fixed pattern and gives a single-shot `pi-context-exceeded` code; the raw error
  text, as before, never goes anywhere (ADR 0025).
- Child processes: spawn without a shell, an env allowlist, timeout→SIGKILL, capped
  output; pi gets an isolated temporary profile.
- A `command` detector and its `command --version` probe run in the directory of the
  `--config` file (the operator-trusted source of `customDetectors`), not in the
  scanned repository's root or the launch directory. The `gitleaks` and `pi` probes
  inherit the launch directory; inside a repository only git works.
- Drift for a nested target translates porcelain paths from the Git root into
  target-relative paths through the protected `git rev-parse --show-prefix`; external
  paths are never included.
- git in a foreign repository does not run commands from its `.git/config`: every
  call pins `core.fsmonitor=false`, and `git status` gets empty
  `filter.<name>.clean/smudge/process` drivers and `--ignore-submodules=all`; a driver
  with `=` in its name cannot be overridden, such a repository is rejected.
- The dashboard line context reads only the scan's commit blob:
  `git -c core.fsmonitor=false cat-file blob <headSha>:./<path>` through `spawn`, an
  argument array without a shell, an allowlisted environment, a 1 MiB output cap, a
  10 s timeout with SIGKILL; one context in flight per process; the path comes only
  from this scan's `scan_manifest`, secret types are refused without text (suffixes
  `.pem`/`.key`/`.p12`/`.pfx`/`.jks`/`.kdbx`/`.gpg`/`.asc`/`.ovpn`/`.keystore`/`.p8`/
  `.ppk`/`.tfstate`, names `.netrc`/`.pgpass`/`.htpasswd`/`.env`/`*.env.*`/`.npmrc`/
  `credentials`/`.git-credentials`/`.pypirc`/`.s3cfg`/`.boto`/`.dockercfg`, prefixes
  `id_rsa`/`id_ed25519`/`id_ecdsa`/`id_dsa`/`secrets.`), lines are at most 400 code
  points with control characters, C1, `U+FEFF`, `U+061C`, zero-width, bidi,
  `U+2060–U+2064`, isolates and `U+FFF9–U+FFFB` replaced by a visible marker without
  shifting the length, and the sha256 of the decoded text is checked against the
  manifest (a mismatch — 409).
- Report dir 0700, files 0600 (chmod after write).
- The baseline file: bounded reading (a regular file, not a symlink, ≤4 MiB), atomic
  writes at 0600, only HMAC-SHA256 of masked fragments, version 2 format (a multiset:
  repeated keys); it suppresses only the exit code (the `cli-contract-baseline` spec).
  A version 1 file (unkeyed sha256) is rejected.
- The baseline secret `CODESCAN_BASELINE_KEY`: read only from the environment snapshot
  (`io.env`), only with `--baseline`/`--write-baseline`, checked before the scan
  (missing, empty, shorter than 16 characters — code 2, no fallback to an unkeyed
  hash). It lives only in the CLI digest's closure: the `core` domain gets a function,
  not the key, and reads no env. The key is not part of `ScanConfig`, the configuration
  hash, the request fingerprint, history, the report, `summary.json`, stdout/stderr or
  error texts; it is never passed to child processes (their environment is an
  allowlist, and custom detectors' `headersEnv` and `pi.apiKeyEnv` cannot reference
  `CODESCAN_*` or `CODE_SCANNER_*`). The key and the baseline file are checked before
  the central history opens. A baseline with another key suppresses nothing.
- The directory and queue APIs pass the shared Host/Origin/token control; `ui` listens
  on `127.0.0.1` only.
- The directory browser's trust root is the canonical `$HOME` from the injected
  `os.homedir()`: the `realpath` of the path and of every component stays inside the
  root at component boundaries; traversal and external links give
  `403 outside-home`. `.ssh`, `.gnupg`, `.aws`, `.code-scanner` are forbidden, also
  through links; `hidden=1` does not lift the ban.
- The directory browser returns only names, paths and the `.git` flag — no file content
  or metadata; Git is not run. The limit is 2,000 entries. `planned` reads only the
  manifest, at most 50,000 paths.
- The queue of new scans is the `queued_scans` table of the central SQLite history
  (from schema version v11), at most 20 waiting and 100 tickets in the shared
  registry. Only allowed parameters — no config/environment/findings; terminal tickets
  clear their parameters. Directory 0700, DB/sidecars 0600. FIFO is decided by the
  sequence, claiming uses the existing `run_lock`; scan creation and started are
  atomic, and a successful queued cancel prevents the start.
- Queue recovery first weighs the scans row, then a live lease, then parameter
  errors/expired deadlineAt/vanished targets. A stale claim without a scan repeats the
  preparation under the same ID; an existing scan is not restarted automatically.
  Resume and adding a stream are not queued. Shutdown keeps pending and stops local
  timers.
- The UI warning about a skipped cache chmod is a fixed text in stderr and a boolean
  cachePermissionsWarning in the summary/API, without a path or the raw message. The
  write is fenced and non-fatal; on finish/resume only a verified marker is kept. The
  dashboard notification uses polite status.
- The live progress snapshot `scans.progress_json` carries stream keys, numbers
  (`perStream`, `streamActivity`) and an optional `files`: paths, excerpts, prompts
  and free model text are never written into it and never leave the loopback
  dashboard. The `GET /api/streams?check=1` probe is under the shared guard and with
  the `X-Codescan-Request: 1` header (a simple cross-site GET carries no Origin under
  `--no-auth`), reasons carry no key values, full URLs or paths outside `piProfileDir`;
  the "Security invariants" checklist is passed.
- Tail recovery distinguishes the verified `baseInputFp` of a full scan from the exact
  `inputFp`/`detectorFp` of a single stream; the composition root passes the base hash
  only after `verifyBaseScan`. Ambiguous, stale and legacy results are not recovered
  ([ADR 0024](../adr/0024-verified-base-stream-results.md)).
- Gate control: `POST .../streams/:stream/skip`, `.../retry` and
  `POST .../finish-skipped` go through the shared guard (Host, Origin, token, mutation
  headers); `:stream` is only the token `^[A-Za-z0-9_-]+$`, and the operation checks
  that the stream belongs to the scan (otherwise 422). The `scans.stream_state_json` registry stores
  only stream keys; the `CODE_SCANNER_RETRY_ATTEMPTS` variable is read by the
  composition root (`apps/cli`), the application layer sees no environment. The finish
  pass writes only its own stream's findings and done-keys and never touches the
  progress snapshot; `gates` in the API are states and counters, without paths or
  excerpts. Every live SSE `progress` event carries current `gates` computed the same
  way as the initial snapshot. Events of an active job merge at most once per second
  (the latest snapshot flushes before `done`); for a client with a full socket buffer
  only the newest snapshot is kept, and `done` is never skipped.
- The intersection of checked files: `checkedByAll` in the detail, activeJob and every
  `progress` is computed over the full consolidated snapshot, shared with the gates.
  The row's streams, full coverage and live `perStream` all participate; skips,
  errors and missing results exclude the path. OSS is one history stream; the chosen
  tools are already part of its aggregated result. The field is only a non-negative
  safe integer, without paths or excerpts; the client boundary checks this list of
  allowed numeric values. A catalog limited to 20,000 rows does not participate; an
  old server means unavailable. An external scan's quiet re-check reads the exact
  intersection and gates from one snapshot before comparing: a gate change fires SSE
  even when the intersection and the original `progress_json` are unchanged. To
  compute an external scan's gates, no local manager is passed, ruling out a recursive
  progress request.
- gitleaks tmp artifacts live strictly outside the scanned tree. Before the run the
  adapter removes orphaned `code-scanner-gitleaks-[<pid>-]*`: a finished process's
  directory (PID in the name, checked with `kill(pid, 0)`) immediately, an old-format
  directory without a PID by age above one hour; only real directories of the current
  user directly in tmpdir, without dereferencing links and without directories of
  live processes. Residual risk: the liveness check sees only its own PID space. If
  the tmpdir is shared between containers, another live scan's directory looks like a
  dead PID's directory and is removed immediately; in the shipped deployment each job
  has its own `/tmp`, so never share a tmpdir.
- Application-layer code never reads `process.env`/`fetch`/fs directly — only ports
  (ESLint boundaries + no-restricted-globals).
