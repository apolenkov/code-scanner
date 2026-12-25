# Security

Vulnerability and report handling: [SECURITY.md](../../SECURITY.md).

- **The report is a sensitive artifact.** Excerpts are masked by default: two
  characters visible on each edge plus the length. `--mask-edge 1` leaves one
  character on each edge, `--mask-edge 0` hides the value completely. `--reveal` opens the
  excerpts in the report. The report directory is created **outside** the scanned
  tree by default (`code-scanner-report-*` is in .gitignore — do not commit it).
- Raw gitleaks reports and file content are not written to logs or persistent
  artifacts; the temporary gitleaks JSON is `0600` and is deleted within the same
  run.
- The cache key includes the content hash, the check version and the settings hash.
  The cache itself stores paths and masked findings; protect it as a sensitive
  artifact.
- The central history stores masked excerpts; for a scan with `--reveal` it saves
  only finding metadata. The report directory itself under `--reveal` contains
  plaintext and needs protection as a sensitive file.
- `--reveal` does not control data transmission: the selected AGW, `pi` and a
  user HTTP detector receive the file text per their own contract. For a fully
  local run use `--streams oss`.
- The dashboard queue keeps waiting new scans across a UI restart: the same tickets
  and FIFO, up to 20 waiting in the private central SQLite. An expired deadline or a
  vanished target gives a safe ticket error. An already started, interrupted scan is
  resumed separately. A chmod refusal on the cache directory shows in stderr and in
  the scan details: check the directory permissions.
- The dashboard listens on `127.0.0.1` only and by default requires a token: on
  startup `code-scanner ui` prints a URL like
  `http://127.0.0.1:<port>/?token=<generated>` — open it, and a successful login
  issues a temporary session through an `HttpOnly; SameSite=Strict` cookie with a
  redirect to `/`. The token never appears in HTML, JavaScript or any later request.
  `CODESCAN_UI_TOKEN` sets your own token (it is never printed); `--no-auth`
  explicitly turns the check off. The session secret lives only in process memory:
  after a server restart the cookie is invalid, and each instance has its own.
  Programmatic clients may send `X-Codescan-Token`, `Authorization: Bearer` or
  `?token=` to any path. The cookie name contains the port (`codescan-ui-<port>`),
  so servers on different ports do not overwrite each other's sessions. Limitation:
  the browser binds a cookie to the hostname, not the port — the token mode does
  not protect against a hostile local process: the browser will hand the cookie to a
  page on another port of the same host.
- The dashboard API works with the operator account's privileges: starting a scan
  accepts an arbitrary `targetDir`, export — any absolute `outDir` outside the
  scanned directory. A process that passes the token check gets history reading,
  scan starting and report-file writing within the user's rights — that is why the
  server listens on `127.0.0.1` only, the token is on by default, and `--no-auth`
  is for an isolated session only.
- A `code-scanner.config.json` inside the scanned repository is untrusted input:
  only `schemaVersion`, `concurrency` and `cache.enabled` apply; the other keys
  (including `streams`, `customDetectors`, `out`, `cache.dir`) are ignored with a
  warning. To give the scan privileged settings, pass the config explicitly:
  `--config <path>`. Any configuration file is read only as a regular file (not a
  symbolic link) up to 1 MiB.
- The `.env` from the working directory (it may be a foreign repository) is applied
  in full except operator keys: `CODESCAN_*`, `CODE_SCANNER_*`, `NODE_*`,
  `PI_CODING_AGENT_DIR`, `NO_PROXY` (and the other proxy variables) and
  `TMPDIR`/`TMP`/`TEMP` and `HOME`/`USERPROFILE` from the file are rejected with a
  warning — export them in the shell. `.env` is read only as a regular file up to
  1 MiB, otherwise it is skipped.
