# Usage

Source of truth: `code-scanner --help`, the requirements in
`openspec/specs/cli-contract` and the Russian [usage guide](../usage.md).

## Requirements

- Node.js 26 (see `.nvmrc`) and pnpm 12.12.0, which corepack installs from the
  `packageManager` field.
- Git, and Gitleaks 8.27 or later for the `oss` stream.
- Development happens on macOS arm64. CI runs on Linux x86_64
  (`ubuntu-latest`). Windows is not verified.
- The default stream set is `oss`. It works offline and needs no keys. External
  streams start only when you name them, and a missing variable stops the run
  in preflight with the name of what is missing.

## Run from a clone

```sh
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/apps/cli/src/cli.js scan <path-to-repo>           # report directory
node apps/cli/dist/apps/cli/src/cli.js scan <path-to-repo> --reveal  # plaintext excerpts, opt-in
node apps/cli/dist/apps/cli/src/cli.js ui                            # dashboard, 127.0.0.1:7070
node apps/cli/dist/apps/cli/src/cli.js serve <report-dir>            # report viewer, 127.0.0.1:8080
```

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
enable external streams and cannot set the `pi` section, the classifier gate or
the batch options, so the author of a repository cannot redirect its own scan.
Settings that send file text anywhere come from the command line, the
environment or a file you pass with `--config`.

| Variable                                                      | Used for                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGW_BASE_URL`, `AGW_API_KEY`, `AGW_USER_ID`                  | The `agw` stream. The address must be https; http is accepted on loopback only                                                                                                                                                                                                      |
| the variable named in `pi.apiKeyEnv`                          | The `pi` stream key. The `pi` section of the trusted config sets `providerId`, `apiKeyEnv` and `modelId`                                                                                                                                                                            |
| `CODE_SCANNER_PI_GATE_URL`, `CODE_SCANNER_PI_GATE_TOKEN`      | The optional classifier gate before `pi`                                                                                                                                                                                                                                            |
| `CODE_SCANNER_PI_GATE_REVISION`, `CODE_SCANNER_PI_GATE_ROUTE` | The pinned revision and route of the gate deployment, both or neither. An address from the environment or the trusted config enables the gate only with a pin. The pin in the trusted config wins; without `--config` these two variables are the only way to pin the gate for `ui` |
| `CODESCAN_BASELINE_KEY`                                       | Secret for baseline files, at least 16 characters                                                                                                                                                                                                                                   |
| `CODESCAN_UI_TOKEN`                                           | Fixed access token for `ui` and `serve` instead of a random one                                                                                                                                                                                                                     |
| `CODESCAN_HISTORY_PATH`                                       | A separate history database and cache, for example for experiments                                                                                                                                                                                                                  |
| `CODE_SCANNER_RETRY_ATTEMPTS`                                 | Retry attempts for dashboard gate control                                                                                                                                                                                                                                           |

## Flags

`scan <path>`:

| Flag                                                                                       | Meaning                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--out <dir>`                                                                              | Report directory. Default: `code-scanner-report-<timestamp>` next to the target                                                                                                                                                         |
| `--streams <list>`                                                                         | Streams to run: `oss`, `agw`, `pi` or ids from `customDetectors`                                                                                                                                                                        |
| `--domains-file <path>`                                                                    | Extra internal domains, one per line. The `pi` stream also receives up to 50 of them                                                                                                                                                    |
| `--names-file <path>`                                                                      | Roster of full names, one per line                                                                                                                                                                                                      |
| `--max-file-bytes <n>`                                                                     | Per-file size cap                                                                                                                                                                                                                       |
| `--concurrency <n>`, `--pi-concurrency <n>`, `--agw-concurrency <n>`                       | Parallelism, 1 to 128                                                                                                                                                                                                                   |
| `--pi-max-files <n>`                                                                       | File-count cap for `pi`                                                                                                                                                                                                                 |
| `--pi-batch`, `--no-pi-batch`                                                              | Batch several small files into one `pi` call. On by default                                                                                                                                                                             |
| `--pi-gate-url <url>`, `--pi-gate-threshold <p>`, `--pi-gate-model <name>`, `--no-pi-gate` | The classifier gate: files scoring below the threshold (default 0.2) and without findings from the other streams do not reach `pi`                                                                                                      |
| `--no-cache`                                                                               | Bypass the incremental cache                                                                                                                                                                                                            |
| `--reveal`                                                                                 | Do not mask excerpts. The report becomes sensitive                                                                                                                                                                                      |
| `--mask-edge <n>`                                                                          | Visible characters at each edge of a masked excerpt: `2` (default), `1` or `0`. At `0` only the length stays. A trusted config sets it as `maskEdge`; a repo-local config cannot. Another width changes the cache and the baseline keys |
| `--no-fail`                                                                                | Exit with 0 even when there are findings                                                                                                                                                                                                |
| `--write-baseline <file>`, `--baseline <file>`                                             | Write or read keyed hashes of findings. Baselined findings do not set exit code 1                                                                                                                                                       |
| `--config <path>`                                                                          | Trusted configuration file                                                                                                                                                                                                              |

`serve` and `ui` take `--port <n>` (default 8080 and 7070) and `--no-auth`.
`ui` also takes `--config <path>`. Every command takes `--help`, and
`--version` prints the version.

## Exit codes

| Code | Meaning                                                                                       |
| ---- | --------------------------------------------------------------------------------------------- |
| 0    | No findings. Per-file errors and skips do not change the code: read the report                |
| 1    | Findings exist (`--no-fail` turns it into 0; baselined findings are not counted)              |
| 2    | Usage, configuration or environment error, including a failed preflight                       |
| 130  | SIGINT stopped `scan`, or a second stop signal arrived while `scan` or `ui` was shutting down |
| 143  | SIGTERM stopped `scan`                                                                        |
| 129  | SIGHUP (closed terminal or ssh session) stopped `scan`                                        |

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

Excerpts are masked by default, for example `gh…r8 [40]`. Treat the report
directory as sensitive even when masked: keep it under owner-only permissions
and do not commit it.

## Dashboard

`ui` shows the scan history and the findings catalog. From it you can start,
stop and queue scans (up to 20 waiting), resume an interrupted scan, add a
stream to a finished scan, skip or retry a failing stream, and export a report.
The central history is `~/.code-scanner/history.db`.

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

Each demo scans 26 synthetic files twice, before and after a fixed set of
fixes. Every run writes `examples/.demo-work/run-<timestamp>-<id>/` with the
Git repository, the `before/` and `after/` reports, a shared `history.db` and
`comparison.json`. The full demo sends the synthetic text to the configured
services and fails when one is missing. It never falls back to the local mode.

Reports of the local demo: [before](../images/demo-before.png) and
[after](../images/demo-after.png).
