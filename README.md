# Code Scanner

[![CI](https://github.com/apolenkov/code-scanner/actions/workflows/ci.yml/badge.svg)](https://github.com/apolenkov/code-scanner/actions/workflows/ci.yml)

Code Scanner checks the files tracked by Git for data that must not leave a
team: secrets, personal names, internal domains from your list and
confidentiality markers. The report shows the file, line and kind of every
finding and masks the matched text by default.

[Русская версия](README.ru.md)

![Code Scanner HTML report on a synthetic repository: before fixes, 22 findings in 13 of 26 files including a secret; after fixes, 8 findings in 5 files and no secret](docs/images/demo-report.gif)

The report above comes from `NO_PROXY='' pnpm demo:local` on a synthetic
repository, before and after a fixed set of edits. Matched text stays masked, for
example `gh…r8 [40]`.

## What it adds to Gitleaks

| Need                       | How Code Scanner covers it                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| Secrets and tokens         | Gitleaks rules, one run over the tracked files                                              |
| Internal domains           | Rules built from your domain list and `NO_PROXY`                                            |
| Confidentiality markers    | Rules for marker phrases in Russian and English                                             |
| Personal names             | Local rules for Russian full names, run in worker threads                                   |
| One report for every check | Masked HTML, JSON, SARIF and SQLite output plus a remediation plan                          |
| Repeated and long scans    | Deduplication by content hash, a cache, scan history and resume after a crash               |
| Optional external checks   | An anonymization gateway API, an LLM review through `pi`, your own HTTP or command detector |

By default only the local `oss` stream runs and no file text leaves the
machine. External streams start only when you name them in `--streams` or in a file
you pass with `--config`; a configuration file inside the scanned repository
cannot turn them on.
The scanner checks the current tracked files, not the commit history: run
`gitleaks git . --redact` for the history.

## Quick start

You need Node.js 26, pnpm 12.12.0, Git and Gitleaks 8.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm cli scan /path/to/repository   # local oss stream, masked report
NO_PROXY='' pnpm demo:local         # synthetic before/after demo
pnpm cli ui                         # local dashboard on 127.0.0.1:7070
```

Exit code `1` means the scan found something. The command prints the
report directory; keep reports where access suits their content.

## How the project is checked

- CI on every pull request: Gitleaks over the tree and the full history,
  `pnpm audit`, formatting, ESLint with a guard against suppressions, types,
  OpenSpec validation, repository lint, offline link check, build, a smoke
  test of the built CLI and tests with coverage thresholds of 90% lines and
  80% branches in every package except the end-to-end suite.
- Mutation testing of fusion and masking in the core (Stryker, break
  threshold 85%) runs weekly in CI and in the pre-push gate, together with
  a scale smoke test and an online link check.
- CodeQL and OpenSSF Scorecard run on the public repository.
- Requirements live in [`openspec/specs`](openspec/specs), decisions with
  their measurements in [27 ADRs](docs/adr), the threat model in
  [SECURITY.md](SECURITY.md).

## How this project is built

The maintainer sets the work and makes the product decisions:
[CODEOWNERS](.github/CODEOWNERS) names the maintainer as the owner of every
file, and the ADRs below record these calls as the product owner's. Coding
agents write code and documents under the rules in [AGENTS.md](AGENTS.md): a
spec change before a behaviour change, a failing test before new code, and the
full check set from `lefthook.yml` before a push.

The public history starts with one commit, `3d284bf` (2026-12-04), a snapshot
of earlier work. The oldest ADR in it is dated 2026-09-22. The earlier history
is not published, so the repository cannot show how much of the code the agents
wrote, and this text gives no share. At commit `fa38f65` (2026-12-06), all 29
commits after the snapshot carry a Claude co-author trailer.

The snapshot still held internal notes. Later pull requests removed them from
the tree, and git history keeps them. Changes after the snapshot reach `main`
through pull requests ([CONTRIBUTING.md](CONTRIBUTING.md)) and the CI described
above. The [review rules](REVIEW.md) ask for an independent reviewer who lists
findings while the author fixes them.

Decisions are recorded in [docs/adr/](docs/adr/). These changed the direction
of the project:

- [ADR 0008](docs/adr/0008-triage-not-accepted.md) (2026-10-01) did not accept
  the `triage` mode: the scores of the `laya` stream did not separate labelled
  files from clean ones (AUC 0.389), and triage cost more than reviewing every
  file. On the same day [ADR 0009](docs/adr/0009-remove-laya-and-triage.md)
  removed `laya` and `triage`, on the product owner's condition that a stream
  that does not help goes.
- [ADR 0011](docs/adr/0011-pi-batch-default.md) made batch review of small
  files the default. On the measured corpus it took 41 model calls instead of
  100 with no loss of recall: 60 of 60 against 59 or 60 of 60 file by file. An
  agent had raised the residual risk that text in one file can suppress a
  finding in a neighbouring file. The maintainer confirmed the default on
  2026-10-01, and the ADR keeps the risk and the limits of the measurement.
- [ADR 0023](docs/adr/0023-pin-from-endpoint.md) pins the model revision from
  the endpoint. The maintainer accepted the residual risk on 2026-10-06 without
  mitigations. A silent change of model weights inside the same server build is
  not seen by the cache, so an operator has to run a full scan without the cache
  on a schedule, and the preflight warns when more than 35 days have passed
  since the last one.

The measurements behind the decisions are in [docs/evidence](docs/evidence).
ADR 0008 above records one that did not pass its acceptance criteria.

## Repository layout

| Path                 | Contents                                                     |
| -------------------- | ------------------------------------------------------------ |
| `apps/cli`           | Command line: flags, configuration, preflight and wiring     |
| `apps/dashboard`     | React dashboard for scan history and the findings catalog    |
| `apps/viewer`        | React app compiled into the single-file `index.html` report  |
| `packages/core`      | Domain model, ports, scan orchestration, masking and fusion  |
| `packages/detectors` | `oss`, `agw`, `pi`, HTTP and command detectors               |
| `packages/history`   | SQLite scan history and the portable `findings.db`           |
| `packages/report`    | Report writers and templates                                 |
| `packages/e2e`       | End-to-end tests, the synthetic recall corpus and benchmarks |

## Documentation

The detailed documents are in Russian.

- [Usage and options](docs/usage.md)
- [Architecture](docs/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Reporting a vulnerability](SECURITY.md)

## License

[MIT](LICENSE).
