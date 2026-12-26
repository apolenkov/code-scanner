# Code Scanner

Code Scanner checks the files tracked by Git for data that must not leave a
team: secrets, personal names, internal domains from your list and
confidentiality markers. It is for teams that hand repositories outside their
boundary — to clients, contractors or the public — and for the reviewers of
such handovers. The report shows the file, line and kind of every finding and
masks the matched text by default.

[Russian version](README.ru.md)

![Animation in four beats. The first states the purpose: finds secrets and
personal data before you publish — over the files of a synthetic repository of
26 Git-tracked files, looking for secrets, personal names, internal domains
and confidentiality markers. Then the scan reports 22 masked findings in 13 of
26 files, among them a credential; after one round of fixes 8 findings remain
in 5 files and no secret. The last frame says “8 left, no secrets — ready for
review” and lists the report of every run: index.html, findings.json,
findings.sarif, findings.db and remediation-plan.md.](docs/gif/overview.gif)

The animation shows the `pnpm demo:local` run on the synthetic fixture from
`examples/`: why the scan exists, what it finds (masked), what fixes change
and the final verdict with the report files. The same run on the real report
page, before and after a fixed set of edits:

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

You need Node.js 26, pnpm 12.12.0, Git and Gitleaks 8.27 or newer.
Node 26 does not include Corepack; see the [installation steps](ONBOARDING.md#requirements)
if you do not already have the pinned pnpm version.

```sh
git clone https://github.com/apolenkov/code-scanner.git
cd code-scanner
pnpm install --frozen-lockfile
pnpm build
pnpm cli scan /path/to/repository   # local oss stream, masked report
pnpm demo:local                     # synthetic before/after demo
pnpm cli ui                         # local dashboard on 127.0.0.1:7070
```

For the dashboard, open the exact URL printed by `pnpm cli ui`, including its
bootstrap token. Stop the dashboard with Ctrl+C.

Exit code `1` means the scan found something, `3` means some files could not
be checked ([all codes](docs/en/usage.md#exit-codes)). The command prints the
report directory; keep reports where access suits their content.

## How the project is checked

- Only the bug and vulnerability scan starts by itself once a week; pull
  requests get no automatic checks.
  The CI runs on manual dispatch (`gh workflow run ci.yml`): Gitleaks over the
  tree and the full history, `pnpm audit`, formatting, ESLint with a guard
  against suppressions, file names, spelling, types, OpenSpec validation, repository lint, offline
  link check, build, a smoke test of the built CLI and tests with coverage
  thresholds of 90% lines and 80% branches in every package except the
  end-to-end suite.
- Local hooks are scoped: pre-commit runs a Gitleaks secret scan, Prettier, both
  ESLint passes and spell check on staged changes, file names, types of the affected
  packages, plus commitlint. Pre-push runs only `pnpm check:push`. A branch push runs
  the types of the changed packages and their dependents, the linter over the changed
  files, the tests of the changed packages and their dependents, and looks
  for secrets in new commits since `origin/main`; a document or an image
  selects a package only inside its `src`. The `tools/repository` tests run on every
  push, and a push that changes documents or images additionally runs
  `spec:check`, `repo:lint`, the offline link check, the diagram browser preflight (`docs:diagrams --check`, without rendering) and
  the tests that read documents. The whole-repository static checks (formatting,
  both ESLint passes, types, layers, copies, unused code, spelling and
  file names) are not part of a fast branch push: they are steps of the push set,
  which a push to `main`, a missing `origin/main` and
  any changed path outside package `src/**` that is neither a document nor an
  image (configuration, lockfile, hooks, tools, CI) or is test data (the
  `examples/` corpora) falls back to, with a printed reason. The push set is every
  full check except mutation testing, which stays in `pnpm check:full`. Before any push or manual push/full check, the index and actual tracked
  file contents must match the checked `HEAD` commit. Hidden index flags
  (assume-unchanged and skip-worktree) and untracked non-ignored files
  are refused; the checker stops with a reason instead of checking a different copy. Without `origin/main`, commitlint checks the
  latest commit. `pnpm check:full` is required before merge and runs Gitleaks
  over the tree and history, commitlint, audit, formatting, lint, file names,
  spelling, types, layers, copies, OpenSpec validation, repository lint, build, CLI smoke,
  tests with coverage, mutation testing of fusion and masking (Stryker, break
  threshold 85%), offline and online link checks, architecture diagrams and
  the scale smoke test.
- Mutation testing (Stryker) runs in `pnpm check:full` and in CI on manual
  dispatch (`gh workflow run mutation.yml`).
- OpenSSF Scorecard and CodeQL run in the public repository on manual dispatch
  (`gh workflow run codeql.yml` and `gh workflow run scorecard.yml`) and once a
  week on their own.
- Requirements live in [`openspec/specs`](openspec/specs), decisions with
  their measurements in [24 ADRs](docs/adr), the threat model in
  [SECURITY.md](SECURITY.md).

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
- [Reporting a vulnerability](SECURITY.md)

## License

[MIT](LICENSE).
