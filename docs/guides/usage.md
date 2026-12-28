# Usage

## Requirements

- Platform: verified on macOS arm64 (manual and demo runs), Linux x86_64 on Ubuntu
  (the test suite in CI) and in Linux arm64 containers (alpine, bookworm-slim; see
  the [check boundary](../architecture/file-handling.md#the-binary-file-and-archive-check-boundary)); Windows was not tested.
- Node `>=26 <27` (see `.nvmrc`), `pnpm@12.12.0`. Node 26 does not include
  Corepack; see the [installation steps](../../ONBOARDING.md#requirements).
- External binaries: `gitleaks` 8.27 or newer (`oss` stream), `pi` (`pi` stream).
  Versions 8.19.1 through 8.26 have the `gitleaks dir` command but no
  `--max-archive-depth`: the scan runs, archives are not opened, and if the files
  include archive-like ones the report flags the files with `oss-gitleaks-incomplete`.
  On 8.19.0 the command exists but the scan ends in error. Before 8.19 there is no
  `gitleaks dir` command and the stream does not start.
- Env: `AGW_BASE_URL`, `AGW_API_KEY`, `AGW_USER_ID` (`agw` stream), and for the `pi`
  stream the `pi` section of a trusted `--config` plus the key variable named by
  `pi.apiKeyEnv` (see below). There is no AGW address in the code: `AGW_BASE_URL`
  sets it (https; http is allowed only on loopback). Export it in the shell;
  the CLI refuses that setting in `.env`.
- The default stream set is `oss`: it works without network and keys. External
  streams are enabled explicitly; without their configuration the preflight ends the
  run with an error and names the missing variable.

### Set the Pi model address

Set `pi.baseUrl` in a trusted JSON file outside the scanned repository and
pass its path with `--config`. Use the HTTPS API root supplied by your model
operator, including any version prefix. Omit `/chat/completions`, credentials,
query parameters and fragments. Only choose a service you trust with the key
and file contents. HTTP is allowed only on loopback (`127.0.0.1` or `[::1]`).
The example assumes a local service on port 8080. Replace the address and
model settings with yours. There is no need to edit the bundled profile.

The `pi` stream starts only with a full `pi` section in the trusted `--config`; there
are no defaults, and the preflight names the missing fields. The names below are an
example, not a requirement:

```json
{
  "schemaVersion": 1,
  "pi": {
    "baseUrl": "http://127.0.0.1:8080/v1",
    "providerId": "my-provider",
    "apiKeyEnv": "MY_PI_API_KEY",
    "modelId": "vendor/model-1"
  }
}
```

`apiKeyEnv` is the name of the environment variable holding the key:
`[A-Z][A-Z0-9_]*`, not an operator variable (`PATH`, `HOME`, `NODE_*` and the like)
and not another stream's key or the scanner's own variable (`AGW_*`, `CODESCAN_*`,
`CODE_SCANNER_*`, your detectors' `headersEnv`). The provider and model are part of
the verdict's provenance and the request fingerprint. To choose Pi in the dashboard, run
`code-scanner ui --config <path>`. When resuming or adding a stream, pass the dashboard
the same configuration the scan was created with. The operator picks the path on the
command line. The dashboard keeps Pi's batch mode even when the file says
`piBatch: false`. The `serve` command opens a finished report.

Developer tools take the same set from their own environment; everything in them is
synthetic data:

| Variables                                                                                           | Where set             | For                                                                                                   |
| --------------------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------- |
| `DEMO_CONFIG_PATH`                                                                                  | environment or `.env` | `pnpm demo`: path to a trusted config with a `pi` section; the key is the variable in its `apiKeyEnv` |
| `LIVE_PI_PROVIDER_ID`, `LIVE_PI_API_KEY_ENV`, `LIVE_PI_BASE_URL`, `LIVE_PI_MODEL_ID` (and `LIVE=1`) | environment           | live Pi measurement (`recall:live`, `live-canary`): paid per token, not in CI                         |

## Running from a clone

A ready CLI without a build — [Installing from a release](../../ONBOARDING.md#installing-from-a-release).
Below is running from a clone of the repository.

Replace `/path/to/repository` and `/path/to/report` with the actual Git repository and report directory paths.

```bash
git clone https://github.com/apolenkov/code-scanner.git
cd code-scanner
pnpm install --frozen-lockfile
pnpm build
pnpm cli scan "/path/to/repository"            # → code-scanner-report-*/
pnpm cli scan "/path/to/repository" --reveal   # plaintext excerpts (opt-in!)
pnpm cli ui                             # local dashboard, 127.0.0.1:7070
pnpm cli serve "/path/to/report"             # loopback viewer (:8080)
```

For the dashboard, open the exact printed URL including its bootstrap token.
Stop it with Ctrl+C.

## Demo

```bash
pnpm demo                    # AGW + OSS + Pi, Pi checks every eligible file
pnpm demo:local              # OSS only, no external services
```

A regular run performs two scans of 26 synthetic files: before and after a preset set
of fixes. It uses AGW, OSS and Pi, with Pi checking every eligible file. `demo:local`
explicitly runs OSS only. Missing dependencies or keys end a run with external streams
in error — there is no automatic fallback to local mode.

Before creating the run directory, the demo checks `git`, Gitleaks with `dir` support,
Pi and AGW. The root `.env` loads with already-exported values taking priority. Runs
with external streams need a non-empty, shell-exported `AGW_BASE_URL`,
`AGW_API_KEY`, `AGW_USER_ID`, the pi key variable
(the name is set by `apiKeyEnv`) and `DEMO_CONFIG_PATH` — a trusted config with a `pi`
section. How to verify the result is in [reviewing the demo report](demo.md). The
synthetic fixture's text will be sent to the configured external services.

Each run is saved in a new directory `examples/.demo-work/run-<timestamp>-<id>/`: it
holds the Git repository, the `before/` and `after/` reports, a shared `history.db` and
`comparison.json`. Earlier results are kept; the directory is excluded from Git. Open
`before/index.html` and `after/index.html`, and in `comparison.json` check the verdicts
and Pi coverage, the finding sources, deduplication and token spend. If the
gateway does not reveal the pinned model revision, the comparison keeps
`modelRevision: "unknown"`; the demo does not substitute a model or route identifier
for it.

Report screenshots from `pnpm demo:local`: [before the fixes](../images/demo-before.png)
and [after](../images/demo-after.png). The README shows both states in a
[GIF](../images/demo-report.gif) (English captions) and in the
[Russian version of the GIF](../images/demo-report.ru.gif): the 1280 × 720 frames were
shot over `file://`. The top caption was added during assembly, and the temporary
checkout path in the report header was replaced with a synthetic path for publication.

## Report, dashboard and adding a stream

`scan` writes the full report and adds the scan to the central history. `ui` shows the
history and the catalog; through it you can start and stop a scan, resume it, run an
additional stream and export the report. Export from the dashboard by default creates
`code-scanner-report-<id>` next to the target repository and shows the exact path in
the interface.

Read the coverage warning in the report header before interpreting zero findings.
The check mark requires a nonempty set of clean files and complete checks.
If any files failed or were skipped, open **Files** to see why.

A database with another schema version (the central `~/.code-scanner/history.db` or
`findings.db` from the `--out` directory) is rejected and left unchanged. Move it
together with the `-wal` and `-shm` files if they exist.

If the scanner process was killed (SIGKILL, a reboot), the scan stays in the history
with status "running" until its lease expires (~45 s). After that the dashboard marks
the run "interrupted" and offers Resume: open `ui`, pick the interrupted scan and
resume it — saved groups are not rescanned, but unfinished work may repeat. Before the
lease expires, a dead run is indistinguishable from a live one, so after a crash you
may need to wait about a minute before resuming becomes available.

An additional run must use the original saved list of tracked files and Git modes. If the working
tree changed, the dashboard shows the divergence and asks for explicit confirmation;
new files are not added to the old scan. For old history without a saved list, a safe
additional run is unavailable. `oss` can run in parts (`fio`, `gitleaks`).

The dashboard does not replace the report: the central DB serves as the shared history
between runs, while `findings.db` inside each directory is a portable snapshot of that
specific report. To open the dashboard after the build, `pnpm cli ui` is enough; no
global install is needed.

## Exit codes

Exit codes: `0`: the run reached the end with no findings and no check errors; `1`:
there are findings (`--no-fail` turns this off; baseline findings do not count); `3`:
no findings affect the code, but at least one file could not be checked (or was skipped
with `--fail-on-skip`); `2`: a startup, configuration or environment error (including
a bad argument, a missing `--config` file, a failed preflight or a write failure on stdout or stderr); `130` — Ctrl+C
(SIGINT) that stopped `scan`, or a repeated signal to `scan` or `ui` while they are
shutting down (both delete their temporary directories before exiting); `143` — SIGTERM
(`kill`, `timeout`, job cancellation) that stopped `scan`; `129` — SIGHUP (closed
terminal or ssh session) that stopped `scan`: a repository that was not fully scanned
never gives code `0`. For background work you need `setsid` or `tmux`: `nohup` does not
protect (Node resets SIG_IGN for SIGHUP).

If the output pipe closes during a scan, the scanner finishes the report and releases the history lock before returning code `2`. A stop signal takes precedence.

A check error: a file could not be read (no permission, I/O error) or a detector
returned no answer. It also covers an archive containing archives nested deeper
than two levels, and a file named by an ERR line in the Gitleaks log: such a
file gets the `oss-gitleaks-incomplete` error, and if the path cannot be attributed,
every archive of the run gets it. Such a file goes into the coverage `errors`, and
`scan` writes their count and error codes to stderr without paths. `--no-fail` does
not affect code `3`. The old behavior, where check errors do not change the code, is
enabled only by the `--allow-check-errors` flag. When there are both findings and errors:

| Flags                                  | Code |
| -------------------------------------- | ---- |
| none                                   | `1`  |
| `--allow-check-errors`                 | `1`  |
| `--no-fail`                            | `3`  |
| `--no-fail` and `--allow-check-errors` | `0`  |

A run stopped without a signal (the "Stop" button in the dashboard, a deadline) does not
give code `0`: with no findings that affect the code it is `3`, and
`--allow-check-errors` does not turn it off.

Code `0` does not mean every file was checked. An unread file (binary, over the
size limit, unsupported encoding) counts in every stream's coverage as `skipped`, even
if a per-repository detector (Gitleaks) saw it; that detector's findings stay in the
report. Rule-based skips do not change the code until `--fail-on-skip` is set: with it,
any skip (including symbolic links, submodules, files deleted from the working copy,
detectors' own limits and the file selection for `pi`) gives `3`, unless findings or
check errors already set the code. See the count and reasons for skips in the report and
`summary.json`.

## Flags

Flags of `scan`:

- `--out <dir>` — the report directory;
- `--streams <list>` — comma-separated streams: `agw`, `pi`, `oss` or the
  `customDetectors` identifiers;
- `--domains-file <path>` — extra internal domains, including Unicode names (the `pi` stream receives them
  too, up to 50; values that are not domain-shaped are dropped, and `scan` warns with
  the count);
- `--names-file <path>` — the person-name list (surname, given name,
  patronymic);
- `--max-file-bytes <n>` — the file size limit; files over 1 MiB skip all checks except Gitleaks by default (if enabled; its own limits apply);
- `--concurrency <n>` — overall concurrency (1–128);
- `--pi-concurrency <n>` and `--agw-concurrency <n>` — the concurrency of the `pi`
  and `agw` streams (1–128);
- `--pi-max-files <n>` — the limit on the number of files for `pi`;
- `--pi-batch` / `--no-pi-batch` — the `pi` batch mode (on by default);
- `--no-cache` — do not use the incremental cache;
- `--reveal` — do not mask excerpts (the report becomes sensitive);
- `--mask-edge <n>`: how many characters on each edge stay visible in a masked
  excerpt. The default is `2`; `1` and `0` are allowed. With `0` only `… [length]`
  remains, the value is fully hidden. A value up to 8 characters always collapses to
  `…`. In the trusted `--config` the same setting is called `maskEdge`, the flag
  outweighs the file, and the scanned repository's configuration cannot set it. Another
  width gives a different cache and different baseline keys for values longer than 8
  characters;
- `--no-fail` — findings do not give exit code 1 (check errors still give 3);
- `--allow-check-errors` — check errors do not change the exit code. Set only by the
  flag, never by the configuration file;
- `--fail-on-skip` — any skip gives exit code `3` unless findings or check errors set
  their code. One stderr line gives the number of skipped files per stream, without
  paths. Set only by the flag; `--no-fail` and `--allow-check-errors` do not turn it
  off;
- `--write-baseline <file>` — write this run's finding keys to a file;
- `--baseline <file>` — do not count findings with keys from the file when choosing
  the exit code;
- `--config <path>` — a trusted configuration file.

Flags of `serve` and `ui`: `--port <n>` (1–65535; defaults 8080 and 7070) and
`--no-auth`. Every command (`scan`, `serve`, `ui`) has `--help`, and
`code-scanner --version` prints the version. The central history is the file
`~/.code-scanner/history.db`; a `CODESCAN_HISTORY_PATH` in another directory gives a
separate history and a separate cache (`<directory>/cache`): `pi` pays for the files
again, and `ui` does not show scans from the other history. The full contract is in
`openspec/specs/`.
