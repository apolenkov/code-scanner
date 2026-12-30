# Code Scanner

Code Scanner checks the files tracked by Git for data that must not leave a
team: secrets, personal names, internal domains from your list and
confidentiality markers. It is for teams that hand repositories outside their
boundary — to clients, contractors or the public — and for the reviewers of
such handovers. The report shows the file, line and kind of every finding and
masks the matched text by default.

[Russian version](README.ru.md)

![Code Scanner finds 22 issues in 13 of 26 Git-tracked files, including one
credential. After fixes, 8 findings remain in 5 files and no secrets are
detected. Review them in index.html, findings.json, findings.sarif, findings.db
or remediation-plan.md.](docs/gif/overview.gif)

Run `pnpm demo:local` to reproduce the scan on the synthetic repository in
`examples/`. The report masks matched text by default. Here is the HTML report
before and after the same fixes.

![Code Scanner HTML report on a synthetic repository: before fixes, 22 findings in 13 of 26 files including a secret; after fixes, 8 findings in 5 files and no secret](docs/images/demo-report.gif)

Matched text stays masked, for example `gh…r8 [40]`.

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
How the `oss` stream measures against gitleaks and trufflehog on a labelled
synthetic corpus: [scanner comparison](docs/evidence/scanner-comparison.md).

## Quick start

You need Node.js 26 (the version is in `.nvmrc`), pnpm 12.12.0, Git and Gitleaks 8.27 or newer.
Node 26 does not include Corepack; see the [installation steps](ONBOARDING.md#requirements)
if you do not already have the pinned pnpm version.

```sh
git clone https://github.com/apolenkov/code-scanner.git
cd code-scanner
pnpm install --frozen-lockfile
pnpm demo:local                     # builds, then a synthetic before/after demo
```

The demo prints the report locations. See [how to review the demo](docs/guides/demo.md).
When ready to scan your own repository, replace `/path/to/repository` with its actual path.

```sh
pnpm cli scan "/path/to/repository" # local oss stream, masked report
pnpm cli ui                         # local dashboard on 127.0.0.1:7070
```

For the optional `pi` stream, [set the Pi model address](docs/guides/usage.md#set-the-pi-model-address) before scanning.

For the dashboard, open the exact URL printed by `pnpm cli ui`, including its
bootstrap token. Stop the dashboard with Ctrl+C.

Exit code `1` means the scan found something, `3` means some files could not
be checked ([all codes](docs/en/usage.md#exit-codes)). The command prints the
report directory; keep reports where access suits their content.

## How the project is checked

- Local hooks check each commit and run `pnpm check:push` before a push.
- Before a merge, run `pnpm check:full`: static checks, tests and coverage,
  mutation testing, CLI smoke, links, diagrams and a synthetic scale test.
- Pull requests do not start GitHub checks automatically; CI and mutation
  workflows run by hand. The bug and vulnerability scan runs weekly.

See [CONTRIBUTING](CONTRIBUTING.md) for tool requirements, exact check commands
and the review process. Requirements live in [OpenSpec](openspec/specs), decisions
with measurements in [ADRs](docs/adr), and the threat model in [SECURITY.md](SECURITY.md).

## How this project is built

Product owner decisions in the ADRs include: remove a model that did not help
([0009](docs/adr/0009-remove-laya-and-triage.md)) and batch small files by
default despite a risk an agent raised
([0011](docs/adr/0011-pi-batch-default.md)).
Coding agents work under [AGENTS.md](AGENTS.md). The public history starts with
a snapshot, `3d284bf` (2026-12-04); 17 of the 19 commits after it, up to
`2636e4e`, carry a Claude co-author trailer. Earlier history is not published,
so no share of agent-written code is given.
All 19 pull requests merged since this GitHub repository was created on
2026-12-04, up to that commit, were merged from the author's account.
More: [how it was built](docs/en/how-it-was-built.md).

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

All documents are written in English. A condensed summary of each full document
is in [docs/en](docs/en/README.md).

- [Usage and options](docs/guides/usage.md)
- [Architecture](docs/architecture/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Reporting a vulnerability](SECURITY.md)

## License

[MIT](LICENSE).
