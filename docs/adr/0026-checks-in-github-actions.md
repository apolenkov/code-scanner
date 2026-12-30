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

On push, pre-push runs only `pnpm check:push`. A normal branch push is fast by
design: it checks the touched parts — the new commits (Gitleaks over
`origin/main..HEAD` and commitlint), the `tools/repository` gates, on a document
or image edit the light document checks, on a package edit `typecheck:changed`,
`typecheck:tools` and `layers`, the linter over the changed files, and the tests
of the touched packages with their dependents. A push to `main` or a fallback
reason (no comparison base, a failed Git read, a changed path outside a package
`src`) runs every `check:full` step but mutation. Only in the full set therefore
stay: `standards:verify`, `ls-lint`, `format`, `spell`, `copies`, `unused`, the
full `typecheck` and `lint`, `audit:dependencies`, `secrets:full`, the build
with its consumers (`cli:smoke`, `test:ci`), `docs:diagrams`,
`docs:lychee-online` and scale-smoke — they run before merge and on `main`, not
on every branch push. Mutation takes about three minutes and stays only in the
manual `pnpm check:full`, required before merge.

## Consequences

A PR gets no check status on its own: whoever prepares the change runs the
full set before merge, and `ci.yml` as needed. Because `ci.yml` starts only on
`workflow_dispatch`, OpenSSF Scorecard reports `CITestsID` (`0/30` merged PRs
checked by CI) and `BranchProtectionID` notes that no status checks are
required to merge onto `main`; both alerts reflect this deliberate trade-off of
running checks locally instead of automatically in GitHub Actions. The release
archive is built locally.
