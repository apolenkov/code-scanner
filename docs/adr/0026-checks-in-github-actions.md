# 0026. Checks in GitHub Actions

- Status: accepted
- Date: 2026-11-22
- Superseded: —

## Context

The main checks run locally in hooks. A run on a clean machine whose result
shows in GitHub is useful for review too.

## Decision

The GitHub Actions workflows run only manually (`workflow_dispatch`):
`ci.yml`, `mutation.yml`, `codeql.yml`, `scorecard.yml` and `release-sign.yml`.
No checks run on pull request, push or a schedule. Actions are pinned by full
SHA; the test `tools/repository/workflows.test.ts` verifies both this and the
manual launches.

A clarification of 2026-12-25: the owner allowed a weekly run of `codeql.yml` and
`scorecard.yml` — once a week only the bug and vulnerability scan starts on its
own. The other workflows still run only manually.

`.github/workflows/ci.yml` on `ubuntu-latest` scans the commit tree and the
whole history (full checkout) with Gitleaks, runs `pnpm audit --audit-level
high`, `format`, `lint`, `ls-lint`, `spell`, `typecheck`, `layers`, `copies`,
`spec:check`, `repo:lint`, `docs:links`, `build`, a smoke of the built CLI and
`test:ci` with Gitleaks required. Gitleaks and Lychee are installed from
releases with SHA-256 verification. The core's mutation tests moved to
`.github/workflows/mutation.yml`.

On push, pre-push first runs the repository-wide static checks by script name
from `standards/checks.json`, including full ESLint and types. Before, a push
finished within a minute and skipped full ESLint; the shared code standard
requires it in the hook, so the time bound was dropped. On a rollback and on a
push to `main`, the remaining steps of `pnpm check:full` then run in
parallel, except mutation: it takes about three minutes and stays in the manual
`pnpm check:full`, required before merge.

## Consequences

A PR gets no check status on its own: whoever prepares the change runs the
full set before merge, and `ci.yml` as needed. The release archive is built
locally.
