# Usage

Source of truth: `code-scanner --help`, the requirements in
`openspec/specs/cli-contract*` and the [usage guide](../guides/usage.md).

## Requirements

- Node.js 26 (see `.nvmrc`) and pnpm 12.12.0. Node 26 does not include
  Corepack; see the [installation steps](../../ONBOARDING.md#requirements).
- Git, and Gitleaks 8.27 or later for the `oss` stream.
- Development happens on macOS arm64. CI runs on Linux x86_64
  (`ubuntu-latest`). Windows is not verified.
- The default stream set is `oss`. It works offline and needs no keys. External
  streams start only when you name them, and a missing variable stops the run
  in preflight with the name of what is missing.

## Run from a clone

Replace `/path/to/repository` and `/path/to/report` with the actual Git repository and report directory paths.

```sh
git clone https://github.com/apolenkov/code-scanner.git
cd code-scanner
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/apps/cli/src/cli.js scan "/path/to/repository"           # report directory
node apps/cli/dist/apps/cli/src/cli.js scan "/path/to/repository" --reveal  # plaintext excerpts, opt-in
node apps/cli/dist/apps/cli/src/cli.js ui                            # dashboard, 127.0.0.1:7070
node apps/cli/dist/apps/cli/src/cli.js serve "/path/to/report"            # report viewer, 127.0.0.1:8080
```

For the dashboard, open the exact printed URL including its bootstrap token.
Stop it with Ctrl+C.

## Streams

| Stream | What it does                                                                                               | Network                                  |
| ------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `oss`  | Gitleaks over the tracked files, plus local rules for Russian full names in worker threads                 | none                                     |
| `agw`  | Sends file text to an anonymization gateway API                                                            | the address in `AGW_BASE_URL`            |
| `pi`   | An LLM review through the `pi` CLI, run after the other streams, on every eligible file                    | the model configured in the `pi` profile |
| custom | Your own HTTP detector (receives `{path, text}`) or command detector (receives the text on standard input) | the address you configure                |

`--streams` takes a comma-separated list. Only `oss` runs by default.

## Configuration trust

A configuration file found in the scanned repository is untrusted. It cannot
enable external streams and cannot set the `pi` section or the batch options, so the author of a repository cannot redirect its own scan.
Settings that send file text anywhere come from the command line, the
environment or a file you pass with `--config`.

| Variable                                     | Used for                                                                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AGW_BASE_URL`, `AGW_API_KEY`, `AGW_USER_ID` | The `agw` stream. Export the address in the shell, not in `.env`. It must be https; http is accepted on loopback only                                              |
| the variable named in `pi.apiKeyEnv`         | The `pi` stream key. The `pi` section of the trusted config sets `providerId`, `apiKeyEnv`, `modelId` and [`baseUrl`](../guides/usage.md#set-the-pi-model-address) |
| `CODESCAN_BASELINE_KEY`                      | Secret for baseline files, at least 16 characters                                                                                                                  |
| `CODESCAN_UI_TOKEN`                          | Fixed access token for `ui` and `serve` instead of a random one                                                                                                    |
| `CODESCAN_HISTORY_PATH`                      | A separate history database and cache, for example for experiments                                                                                                 |
| `CODE_SCANNER_RETRY_ATTEMPTS`                | Retry attempts for dashboard gate control                                                                                                                          |

## Flags

`scan <path>`:

| Flag                                                                 | Meaning                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--out <dir>`                                                        | Report directory. Default: `code-scanner-report-<timestamp>` next to the target                                                                                                                                                         |
| `--streams <list>`                                                   | Streams to run: `oss`, `agw`, `pi` or ids from `customDetectors`                                                                                                                                                                        |
| `--domains-file <path>`                                              | Extra internal domains, one per line. The `pi` stream also receives up to 50 of them                                                                                                                                                    |
| `--names-file <path>`                                                | Roster of full names, one per line                                                                                                                                                                                                      |
| `--max-file-bytes <n>`                                               | Per-file size cap; files over 1 MiB skip all checks except Gitleaks by default (if enabled; its own limits apply)                                                                                                                       |
| `--concurrency <n>`, `--pi-concurrency <n>`, `--agw-concurrency <n>` | Parallelism, 1 to 128                                                                                                                                                                                                                   |
| `--pi-max-files <n>`                                                 | File-count cap for `pi`                                                                                                                                                                                                                 |
| `--pi-batch`, `--no-pi-batch`                                        | Batch several small files into one `pi` call. On by default                                                                                                                                                                             |
| `--no-cache`                                                         | Bypass the incremental cache                                                                                                                                                                                                            |
| `--reveal`                                                           | Do not mask excerpts. The report becomes sensitive                                                                                                                                                                                      |
| `--mask-edge <n>`                                                    | Visible characters at each edge of a masked excerpt: `2` (default), `1` or `0`. At `0` only the length stays. A trusted config sets it as `maskEdge`; a repo-local config cannot. Another width changes the cache and the baseline keys |
| `--no-fail`                                                          | Findings do not set exit code 1. Check errors still set 3                                                                                                                                                                               |
| `--allow-check-errors`                                               | Check errors do not change the exit code. A flag only: no configuration file sets it                                                                                                                                                    |
| `--fail-on-skip`                                                     | A skipped file sets exit code 3 unless findings or check errors already set the code; one stderr line counts skips per stream. A flag only                                                                                              |
| `--write-baseline <file>`, `--baseline <file>`                       | Write or read keyed hashes of findings. Baselined findings do not set exit code 1                                                                                                                                                       |
| `--config <path>`                                                    | Trusted configuration file                                                                                                                                                                                                              |

`serve` and `ui` take `--port <n>` (default 8080 and 7070) and `--no-auth`.
`ui` also takes `--config <path>`. Every command takes `--help`, and
`--version` prints the version.

## Comparing repeated findings

For findings combined from several detectors, the report id uses the file path,
kind, first line and alphabetically first detector. Reordering detector output
preserves that id. Moving the finding or changing the first detector can change
it. The CLI's baseline facility uses a separate set of keyed digests for
matching accepted findings across scans.

See [fusion](../../packages/core/src/application/fusion-mask/fusion.service.ts) and the
[baseline matching rules](../../packages/core/src/domain/finding/baseline.ts).

## Exit codes

| Code | Meaning                                                                                               |
| ---- | ----------------------------------------------------------------------------------------------------- |
| 0    | The run finished with no findings and no check errors                                                 |
| 1    | Findings exist (`--no-fail` turns this off; baselined findings are not counted)                       |
| 2    | Usage, configuration or environment error, including a missing `--config` file and a failed preflight |
| 3    | No finding sets the code, and a file could not be checked (or was skipped under `--fail-on-skip`)     |
| 130  | SIGINT stopped `scan`, or a second stop signal arrived while `scan` or `ui` was shutting down         |
| 143  | SIGTERM stopped `scan`                                                                                |
| 129  | SIGHUP (closed terminal or ssh session) stopped `scan`                                                |

A check error means that a file could not be read (permissions, I/O error) or
that a detector returned no answer. So does an archive that holds archives nested
deeper than two levels, and the file named by an ERR line in the Gitleaks log:
that file gets `oss-gitleaks-incomplete`, and an unmappable line fails closed over
the run's archives. Such a file counts in the `errors` coverage,
and `scan` writes the number of files and the error codes to stderr, without
paths. `--no-fail` does not affect code 3. Only `--allow-check-errors` restores
the earlier behaviour, where check errors leave the code alone. When a run has
both findings and check errors:

| Flags                                  | Code |
| -------------------------------------- | ---- |
| none                                   | 1    |
| `--allow-check-errors`                 | 1    |
| `--no-fail`                            | 3    |
| `--no-fail` and `--allow-check-errors` | 0    |

A run stopped without a signal (the Stop button in the dashboard, a deadline)
never exits with 0: without a finding that sets the code it exits with 3, and
`--allow-check-errors` does not turn that off.

Exit code 0 does not mean that every file was checked. A file the scanner could
not read (binary, over the size limit, unsupported encoding) counts as `skipped`
in every stream's coverage, even when a repo-side detector (Gitleaks) saw it;
that detector's findings stay in the report. Skips by rule leave the code alone
unless `--fail-on-skip` is set: then any skip (including symlinks, submodules,
files deleted from the working tree, a detector's own limits and the file
selection for `pi`) exits with 3 unless findings or check errors already set the
code. The report and `summary.json` give the number and reasons of the skips.

A scan that did not finish never exits with 0. Use `setsid` or `tmux` for
background runs: `nohup` does not protect against SIGHUP here.

## Reports

A scan writes a report directory (default `code-scanner-report-<timestamp>`):

| File                  | Contents                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `index.html`          | Single-file report with the findings catalog                                             |
| `findings.json`       | Findings with stable ordering and no timestamps                                          |
| `summary.json`        | Target, exit reason, configuration hash, counts, per-stream coverage, usage, diagnostics |
| `findings.sarif`      | SARIF 2.1.0 export, always masked                                                        |
| `findings.db`         | Portable SQLite snapshot of the run                                                      |
| `remediation-plan.md` | Checklist grouped by kind of finding, never plaintext                                    |
| `fix-request.md`      | A self-contained prompt for an agent that fixes the findings, never plaintext            |

Read the coverage warning in the report header before interpreting zero findings.
The check mark requires a nonempty set of clean files and complete checks.
If any files failed or were skipped, open **Files** to see why.

Excerpts are masked by default, for example `gh…r8 [40]`. Treat the report
directory as sensitive even when masked: keep it under owner-only permissions
and do not commit it.

## Dashboard

`ui` shows the scan history and the findings catalog. From it you can start,
stop and queue scans (up to 20 waiting), resume an interrupted scan, add a
stream to a finished scan, skip or retry a failing stream, and export a report.
The central history is `~/.code-scanner/history.db`. A database with another
schema version (the central one or `findings.db` in `--out`) is rejected and left
unchanged. Move it away together with its `-wal` and `-shm` files, if present.

A scan killed by SIGKILL or a reboot stays "running" until its lease goes stale,
about 45 seconds. Then the dashboard marks it "interrupted" and offers Resume:
finished groups are not rescanned. A resume or an added stream uses the file set
stored with the original scan. If the working tree changed, the dashboard shows
the drift and asks for confirmation. New files never enter an old scan.

## Demo

```sh
pnpm demo:local   # oss only, synthetic data, no external services
pnpm demo         # agw + oss + pi, needs access to a gateway and a model
```

For the full demo, export a non-empty `AGW_BASE_URL` in the shell. See the
[other requirements](../guides/usage.md#demo).

Each demo scans 26 synthetic files twice, before and after a fixed set of
fixes. Every run writes `examples/.demo-work/run-<timestamp>-<id>/` with the
Git repository, the `before/` and `after/` reports, a shared `history.db` and
`comparison.json`. The full demo sends the synthetic text to the configured
services and fails when one is missing. It never falls back to the local mode.

Reports of the local demo: [before](../images/demo-before.png) and
[after](../images/demo-after.png). The temporary checkout path in the report
header is replaced with a synthetic path for publication.
