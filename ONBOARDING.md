# ONBOARDING — code-scanner

Install the scanner, run it locally and find the guide to adding a detector.

## Quick start

### Requirements

- Node `>=26 <27` (the version is in `.nvmrc`).
- `pnpm@12.12.0` — through Corepack. Node 26 does not ship Corepack (it was
  bundled with Node up to version 25), so install it globally once:
  `npm install -g corepack`, then `corepack enable`. You need `npm` only for this
  one-time bootstrap — every repository command runs through `pnpm`; the version
  is pinned in the `packageManager` field of the root `package.json`.
- `git` — required: only git-tracked files are scanned.
- `gitleaks` 8.27 or newer — for `pnpm test`, the local `oss` stream and the demo
  (`brew install gitleaks`).
- `pi` and the `pi` section of a trusted `--config` (`providerId`, `apiKeyEnv`,
  `modelId`, `baseUrl`; the key is the variable named by `apiKeyEnv`) — for the external `pi`
  stream. This is the CLI `@earendil-works/pi-coding-agent`; install:
  `npm install -g @earendil-works/pi-coding-agent`, then `pi --version` (the
  preflight makes the same call). The `code-secret-scan` profile's compatibility
  was verified by a live canary on Pi `1.1.0` on 11.10.2026
  ([how to check](docs/development/recall-measurements.md#checking-external-stream-connections));
  the measurement `docs/evidence/direct-vs-pi.md` was made on Pi `1.0.2`. The
  profile ships with the scanner, no separate install. Without `pi` and keys, the
  local run `--streams oss` still works.
  Before enabling `pi`, [set the Pi model address](docs/guides/usage.md#set-the-pi-model-address)
  in `pi.baseUrl` in your trusted `--config` file. Preflight stops if the address is missing.
- `AGW_BASE_URL`, `AGW_API_KEY` and `AGW_USER_ID` — for the `agw` stream. There is
  no address in the code: `AGW_BASE_URL` sets your service's address and is taken
  only from the process environment (`export`), never from `.env`.

The variable names are in `.env.example`. Keep the values in a `.env` in the
directory you run the CLI from (the CLI picks it up from the current directory
automatically; exported variables win; keep `.env` in `.gitignore` in the
repository), or export them in the shell. The file may sit inside someone else's
scanned repository, so the loader applies every key of it except operator ones:
`CODESCAN_*`, `CODE_SCANNER_*`, `NODE_*`, `PI_CODING_AGENT_DIR`, `NO_PROXY` (and
the other proxy variables) and `TMPDIR`/`TMP`/`TEMP`, `HOME`/`USERPROFILE` and
`AGW_BASE_URL` are rejected with a warning — export them in the shell. This is not
an allowlist of three credentials: any other names pass, and user detectors read
their variables through `headersEnv`. Never commit real keys anywhere.

### Installing from a release

To run without a clone, `pnpm` or a build, take the ready release archive. You need
Node `>=26 <27`, plus `git` and `gitleaks` 8.27 or newer on PATH (`gitleaks` for
the `oss` stream). New signed releases additionally need `cosign`. The archive,
checksum and signature are on the
[releases page](https://github.com/apolenkov/code-scanner/releases). The archive
is built locally by the releaser; the `keyless` signature is added by the workflow
[`release-sign.yml`](.github/workflows/release-sign.yml): run it by hand on the
tag while the release is still a draft, without the releaser's login or personal
key.

Releases `v0.3.1` and earlier are unsigned: they only have `.tgz` and `.sha256`,
and the SHA check below applies without `cosign`. For new releases, a missing
expected signature is an error, not a reason to fall back to SHA-only checking.

1. Download into one directory: `code-scanner-X.Y.Z.tgz`,
   `code-scanner-X.Y.Z.tgz.sha256` and, for a new signed release,
   `code-scanner-X.Y.Z.tgz.sigstore.json`. For `v0.3.1` and earlier the last file
   does not exist.
2. Enter the directory with the files (`cd /path/to/downloads`), set
   `archive=code-scanner-X.Y.Z.tgz` and check the checksum:
   `sha256sum -c "$archive.sha256"` (on macOS — `shasum -a 256 -c
"$archive.sha256"`). Without `OK`, do not extract the archive.
3. For a new signed release, verify the signature before extracting. The expected
   `SIGNER_IDENTITY` and `SIGNER_ISSUER` are the exact public literals from the
   table in [SECURITY.md, "Release signing"](SECURITY.md#release-signing) on the
   main branch. For tag `vX.Y.Z`, `SIGNER_IDENTITY` is
   `https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/vX.Y.Z`
   and `SIGNER_ISSUER` is `https://token.actions.githubusercontent.com`. Do not
   derive them from `.sigstore.json`, the release or other assets: the trust
   anchor is `SECURITY.md` on the main branch. Set both variables in the shell and
   run in the same directory:

   ```bash
   cosign verify-blob --bundle "$archive.sigstore.json" --certificate-identity "$SIGNER_IDENTITY" --certificate-oidc-issuer "$SIGNER_ISSUER" "$archive"
   ```

   If the `.sigstore.json` file is missing, `SIGNER_IDENTITY`/`SIGNER_ISSUER` are
   unset, or the check fails, do not extract the archive: a new release has no
   silent fallback to SHA-only checking. For `v0.3.1` and earlier the step is
   skipped because those releases are unsigned.

4. Extract and run (replace `X.Y.Z` with the downloaded version and
   `/path/to/repository` with your actual Git repository path):

   ```bash
   tar xzf "$archive"
   code-scanner-X.Y.Z/bin/code-scanner --version     # prints X.Y.Z
   code-scanner-X.Y.Z/bin/code-scanner scan "/path/to/repository" --streams oss
   ```

The version is in the `VERSION` file inside the directory and in the `--version`
output. Run `bin/code-scanner` by path or add the `bin` directory to PATH; a
symlink to the file itself is not supported. To update, take the archive of the
new tag and extract it alongside; to roll back, run the archive of the older tag —
it is self-contained. How a release is made — in `CONTRIBUTING.md`, section
"Releasing a version".

### Clone and build

```bash
git clone https://github.com/apolenkov/code-scanner.git
cd code-scanner
npm install -g corepack   # once: Node 26 has no Corepack
corepack enable           # from now on only pnpm — it takes the version from packageManager
pnpm install --frozen-lockfile
pnpm build
```

### Dashboard

```bash
pnpm cli ui
```

Starts the local dashboard on loopback only, using port 7070 by default.
Open the exact printed URL including the bootstrap token. Stop it with Ctrl+C. It shows the scan history from `~/.code-scanner/history.db`, lets you
start, stop and resume scans, and export a report. The findings catalog uses the
same explanations and sorting as the portable HTML; with `--reveal` the central
history still saves no excerpts.

The queue of new scans survives a UI restart in the same central history: IDs and
the order of waiting tickets are kept. The limit is 20 waiting tickets across all
UI processes. A passed deadlineAt or a vanished target gives a ticket error;
without a deadline there is no arbitrary TTL. Stopping the UI saves the queue. A
scan that had already started needs a separate resume after a crash. A
cache-permissions warning appears in stderr and in the scan details; check the
directory permissions.

Run `pnpm demo:local` to build the scanner and scan the sample repository.
The demo scan does not write to the shared history: each run uses its own
`history.db`. To open the last run's history in the dashboard:

```bash
run_dir="$(find examples/.demo-work -mindepth 1 -maxdepth 1 -type d -name 'run-*' -print | sort | tail -n 1)"
CODESCAN_HISTORY_PATH="$run_dir/history.db" \
  pnpm cli ui
```

### A real scan

```bash
# a fully local run, no keys and no egress
pnpm cli scan /path/to/repo --streams oss

# the default set is oss only; external streams are enabled explicitly
# (needs AGW_BASE_URL, AGW_API_KEY, AGW_USER_ID)
pnpm cli scan /path/to/repo --streams oss,agw
```

- The target is a git repository: the preflight checks `git rev-parse`, the
  binaries and keys of the selected streams only, and prints all problems at once
  (exit 2).
- By default the report is created next to the repository:
  `code-scanner-report-<timestamp>/`. It is a sensitive artifact — its pattern is in
  `.gitignore`; never commit it or put it in shared spaces (see
  `SECURITY.md`). `index.html` opens as a local file; `serve <report-dir>` is an
  optional loopback viewer.
- `fix-request.md` in the report directory is a ready task for an external fixer
  agent: the list of findings with locations and the required checks. It contains
  no finding values — you can hand the file to an agent directly.
- `--reveal` exposes excerpts in the report directory — only when you need to;
  the central history then still stores only finding metadata.

## Where the data goes

- `oss` — nowhere: Gitleaks and the person-name (FIO) rules run locally.
- `agw` — the text goes out in chunks to the external AGW endpoint.
- `pi` — the file text goes to the configured model through the `pi` CLI; by
  default small files are combined into one batched call (refuse with
  `--no-pi-batch` or `piBatch:false` in the trusted `--config`). A file larger
  than the `piWindowTokens` window (48 000 estimated tokens by default) goes to
  the same recipient in several calls — non-overlapping line windows; there is
  no new recipient. Repeat runs reuse results only with pinned versions (the
  operator `pi` section or `pi.pinFromEndpoint: true` in the trusted `--config`;
  scans from `ui` run without pins) — without pins every repeat pays again, and
  when pinning from the endpoint the preflight warns about a full scan with
  `--no-cache` older than 35 days.
- `custom` HTTP — `{path, text}` to the address from the configuration: before
  enabling it, check the address and whether sending there is allowed.
- A fully local run: `--streams oss`.

## Other sections

- [Reviewing the demo report](docs/guides/demo.md)
- [Binary files and archives: what gets checked](docs/security/archive-check-limits.md)
- [How to add one more detector](docs/guides/add-detector.md)

## Links

- [docs/architecture/architecture.md](docs/architecture/architecture.md) — layers,
  the `Detector` contract, the data flow, the "How to add a check" section.
- [CONTRIBUTING.md](CONTRIBUTING.md) — the checks (`lint`, `typecheck`, `test`,
  `spec:check`, `repo:lint`), code rules and the OpenSpec process.
- [SECURITY.md](SECURITY.md) — report handling and where to report vulnerabilities.
- [.env.example](.env.example) — environment variable names (no values).
- [openspec/specs/](openspec/specs/) — the behavior contract: `cli-contract`,
  `detector-*`, `dashboard-history`; the `customDetectors` format is in
  [detector-custom/spec.md](openspec/specs/detector-custom/spec.md).
- [README.md](README.md) — the overview; flags in [docs/guides/usage.md](docs/guides/usage.md),
  security in [docs/security/security.md](docs/security/security.md).
- The decision history — `docs/adr/README.md` (including ADR 0009 about the removed
  `laya` stream: old reports and history with its data are readable, but not
  resumed).
