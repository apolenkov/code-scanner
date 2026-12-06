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

## How this project was built

I built Code Scanner from September to December 2026 together with AI
coding agents. The repository shows who did what:

- **My part: requirements and decisions.** Behaviour is specified as
  scenarios in [`openspec/specs`](openspec/specs). Major decisions are ADRs
  in [`docs/adr`](docs/adr), and ten of the 26 record my calls: for example
  the cheap gate in front of the model call
  ([ADR 0020](docs/adr/0020-kev-gate-direct-llm.md)), batch review by
  default ([ADR 0011](docs/adr/0011-pi-batch-default.md)) and dropping the
  Laya stream ([ADR 0009](docs/adr/0009-remove-laya-and-triage.md)). Six
  ADRs cite measurements from [`docs/evidence`](docs/evidence).
- **The agents' part: implementation.** Agents wrote the code under the
  rules in [AGENTS.md](AGENTS.md): a spec change before a behaviour change,
  a failing test before new code, and the full check set from
  `lefthook.yml` before every push. [REVIEW.md](REVIEW.md) sets the rules
  for an independent review of each change. CI repeats most of the checks
  on every pull request.
- **Public snapshot.** The work happened in a private repository. This one
  starts from a single export of that work, commit `3d284bf`. Internal
  notes left in it were removed by later pull requests, and git history
  still holds them. Test fixtures and the notes in `docs/evidence` use
  synthetic data. From here on, changes go
  through pull requests.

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
