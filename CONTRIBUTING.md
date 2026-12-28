# CONTRIBUTING

A guide for people who change code-scanner. The behavior specification lives in
`openspec/specs/`. A closed plan from `openspec/changes/` is deleted after its
requirements move into `openspec/specs/`; the Git history keeps the accepted
deltas. If the code diverges from a requirement, fix the code; if the requirement
is outdated, update it through OpenSpec first.

## Environment

- Node `>=26 <27` (`.nvmrc`), pnpm `12.12.0`. Node 26 does not include
  Corepack; see the [installation steps](ONBOARDING.md#requirements).
- `pnpm install --frozen-lockfile` — everything else runs through the root scripts.
- `pnpm build` builds the CLI, `apps/viewer` and `apps/dashboard`. After the build
  the dashboard starts with `pnpm cli ui`; no global install is needed.
- Install [Gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1)
  for the pre-commit secret scan, tests and the `oss` stream (the version matches CI).
  Choose the release archive for your OS and architecture, put the binary on `PATH`,
  and check `gitleaks version`.
- Even a documentation-only push needs
  [lychee 0.24.2](https://github.com/lycheeverse/lychee/releases/tag/lychee-v0.24.2)
  and a headless browser. Download the appropriate release archive, put `lychee` on
  `PATH`, and check `lychee --version`. CI pins both Linux archive checksums in
  [ci.yml](.github/workflows/ci.yml).
- After `pnpm install`, run `pnpm exec puppeteer browsers install chrome-headless-shell`
  (or set `PUPPETEER_EXECUTABLE_PATH` to an installed compatible Chrome or Chromium).
  Check availability with `node tools/docs/docs-diagrams.ts --check`.
- The optional `pi` binary belongs to its own external stream. The default stream
  set is local `oss`; `agw` and `pi` are enabled explicitly through `--streams` or a
  file from `--config`; configuration inside the scanned repository does not enable them.

## Local checks and pull requests

Send changes into the `main` branch through a pull request (PR) to
`github.com/apolenkov/code-scanner`. CI is GitHub Actions (ADR 0026): once a week only
the bug and vulnerability scan starts on its own, the other workflows run by hand.
`ci.yml` (`gh workflow run ci.yml`) checks Gitleaks
over the tree and the whole history, `pnpm audit`, formatting, the linter,
`ls-lint`, `spell`, types, `layers`, `copies`, `spec:check`, `repo:lint`,
`docs:links`, the build, a smoke test of the built CLI and `test:ci`. Mutation
tests (`.github/workflows/mutation.yml`) run by hand (`gh workflow run
mutation.yml`) and inside the full local set. The release archive is built
locally.

The full set before a merge is `pnpm check:full` (Gitleaks over the tree and the
history, commitlint, audit, formatting, the linter, `ls-lint`, `spell`, types,
`layers`, `copies`, OpenSpec, `repo:lint`, build, CLI smoke, tests with coverage,
mutation, links, diagrams, scale-smoke). Install the tools in [Environment](#environment)
before running it; the browser preflight is the first step.

For local work use an SSH key or `gh auth login`. Do not put tokens in the remote
URL, commands, files, discussions or PR descriptions.

### Reviewing a PR

Open a PR into `main`; merge after review and `pnpm check:full` on the candidate.

### Releasing a version

A release is an annotated tag `vX.Y.Z` on `main` and an archive built locally. CI
does not build or publish the archive and checksum; the release signature is added
by the workflow `.github/workflows/release-sign.yml` — `cosign` in `keyless` mode
via the GitHub Actions OIDC token, without the releaser's login or key.

The order and commands are in
[docs/release/release.md, "Signing and publishing"](docs/release/release.md#signing-and-publishing):
the version in one commit (`version` in the root `package.json`,
`apps/cli/package.json`, `CLI_VERSION` in `apps/cli/src/args/args.ts`), the tag
`vX.Y.Z` on `main`, a local build and `verify` of the archive in a temporary
clone, then the GitHub release with `.tgz` and `.sha256` (the workflow `Release
signature` adds `code-scanner-X.Y.Z.tgz.sigstore.json`). Releases `v0.3.1` and
earlier are not signed; installation is in `ONBOARDING.md`.

### Git hooks and commit messages

`pnpm install` installs the lefthook hooks (the `prepare` script, configuration in
`lefthook.yml`):

- pre-commit — `gitleaks`, `prettier --check`, both ESLint passes and `cspell` over
  the staged changes, `ls-lint`, and the types of every package the edit touches
  together with the packages that depend on it;
- commit-msg — commitlint (`commitlint.config.ts`): Conventional Commits (plus
  `merge:` and `Merge branch …`), a scope from the list, a title up to 100
  characters;
- pre-push — `pnpm check:push`, and nothing else. Pushes scan `origin/main..HEAD`
  (all of `HEAD` if `origin/main` is missing) because commits in `origin/main` are
  already published and only `pnpm check:full` rescans the entire history.
  Git applies local settings inside `.git` that can hide findings, so the check
  cannot guarantee coverage in their presence. The branch checks also cover
  commitlint for `origin/main..HEAD`, the types of the touched packages
  and of the packages that depend on them (`typecheck:changed`), `typecheck:tools` and `layers`
  when a package is touched, the linter over the
  files
  the branch changed (both ESLint passes), the tests of the touched packages and their
  dependents, and the whole `tools/repository` folder (`stop-list`, `internal-ids`,
  `core-boundary`): its tests read the tracked code and so run on every fast push.
  Tests of changed packages run through `--changed
origin/main`; tests and helpers that open files directly run whenever the package
  changes; dependent packages run their tests in full. Any file inside a package `src`
  selects it, documents and images included: a test may read such a file as data.
  Outside a package `src` documents and images do not select packages, and an edit to
  documents, images or OpenSpec adds `spec:check`, `repo:lint`, `docs:links`, the
  diagram browser preflight (`docs:diagrams --check`, without rendering) and the tests that read these
  documents (the whole `tools/docs` and `tools/release` folders and
  `tools/lint/spell.test.ts`).

The push set with a printed reason (a list of up to 10 paths) runs when pushing to
`main`, when `origin/main` is missing, when the selection fails, and for a changed
path outside the packages' `src/**` that is neither a document nor an image
(settings, the lockfile, `tools/`, hooks, root files, CI workflows). A document or
image that a test reads, or that lies in a test data folder (`fixtures`, `testdata`,
snapshots, the `examples/demo-repo` and `examples/demo-fixes` corpora), is not a
document: outside the packages' `src/**` it gives the full set, inside it selects its
package. The push set is the full set with the push commit range and without mutation. `typecheck`, `lint`,
`test:ci` and `docs:diagrams` run one at a time, the other steps in parallel. The
other whole-repository static checks (`standards:verify`, `ls-lint`, `format`, `spell`,
`copies`, `unused`, the whole `typecheck` and `lint`) are steps of this set
and not of the hook itself. The full set of checks stays one separate command,
`pnpm check:full`, and it stays required before a merge. Before a push or manual push/full check, the actual tracked file contents and
index must match the checked `HEAD` commit. The checker refuses assume-unchanged
or skip-worktree flags and untracked non-ignored files instead of checking another
copy. Without `origin/main`, commitlint checks the
last commit. The commit being pushed must match `HEAD` (tags are dereferenced); a
deletion-only push or an empty hook input runs no checks. Linked worktrees are
supported. The checker compares the ordinary index and original Git objects,
ignoring local replacement refs. There are no skips via `CI` or agent
variables.

The hooks install into the shared git directory and work in every working tree
(`.worktrees/*`) without a separate install.

### Private-name check

The test `tools/repository/stop-list.test.ts` compares tracked files against a name
list. The path comes from `CODESCAN_PRIVATE_IDENTIFIERS` (spaces and a symbolic link
are allowed), otherwise `~/.config/code-scanner/private-identifiers.json`; a file
inside the repository is forbidden. The format is a JSON array of non-empty strings
with no extra fields. Use letters, digits and combining marks. The supported
separators are spaces, hyphens, underscores, dots and slashes. Each entry must
match its own text. An unsupported entry stops the check and the error identifies
the item by number only. A broken list, an empty or unreadable file fails the test;
with an explicit path, a missing file also fails it without printing content in the
message. Without the variable and the file, the test reports a skip in one line;
`CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS=1` requires the file. The hooks pass the path
to the `test:ci` and `test:repository` steps. A finding prints the entry number and
`path:line` without the
name.

## Code rules

`pnpm lint` runs ESLint with a strict TypeScript standard (`strictTypeChecked`,
`stylisticTypeChecked`, the `functional`, `sonarjs`, `simple-import-sort`,
`project-structure` plugins), a pass with `--no-inline-config` and the folder-tree
check. `pnpm ls-lint` checks file names. Inside functions, loops, `let` and
mutation of local arrays, `Map` and `Set` are allowed; `functional/no-loop-statements`
and `functional/immutable-data` are off, `functional/no-let` is on with
`allowInFunctions: true`. Top-level `let` and `var`, assigning to parameters and
their fields (`no-param-reassign` with `props: true`), classes and `this` are
forbidden. Inline `eslint-disable`, `@ts-ignore` and `prettier-ignore` are forbidden
(`noInlineConfig`); targeted exceptions live only in `eslint-config/exceptions.ts`
with a reason, and they remain only for external-tool requirements. Prettier
(`prettier.config.ts`) — width 100. The suppression history is in
[ADR 0007](docs/adr/0007-lint-suppression-guard.md).

The `@ts-expect-error` directive is also forbidden in tests and fixtures. The domain
and application layers, and non-test detector code, use static import declarations,
including `import type`: `import()` expressions and types like `import("…").Type` or
`typeof import("…")` fail the check. In tests and detector scripts, relative import
types also use static declarations so the package-boundary rule can check them.

- **Names and structure**: `ls-lint` — kebab-case names and `*.test.ts`/
  `*.test.tsx` tests; `folder-structure.config.ts` describes the folder tree;
  `tools/lint/structure-check.ts` limits a folder to 12 TypeScript files; fix
  violations by moving files.
- **Layers and checks**: `pnpm layers` (dependency-cruiser and ESLint boundaries),
  `pnpm unused` (knip), `pnpm copies` (jscpd; `*.test.ts` and `*.fixture.ts` files
  are excluded in the script itself, duplicates in production code are forbidden).
  The single local check is `pnpm check`.

- **Code is English only**: identifiers, comments, error messages, tests.
  Documentation (`docs/`, `openspec/`, root `*.md`) is English too; the only language
  exception is any `*.ru.md` — the Russian copies next to their English originals,
  `README.ru.md` being the copy of the English front door `README.md`
  (`docs/en/` is a separate English layer checked by `tools/docs/docs-en.ts`). The
  check is `pnpm lang:check`; domain data (person-name (FIO) fixtures, marker lists)
  lives in whitelisted files.
- **Onion architecture** enforced by ESLint boundaries: `core/domain` imports
  nothing outward; `core/application` uses no node builtins — only ports;
  adapters live in `infrastructure`/`detectors`. The layer map is in
  `docs/architecture/layers-and-extension.md`. The cycle check covers `.ts` and
  `.tsx`. Integration tests that create real files or processes live in the
  infrastructure; the domain and application layer checks keep their platform
  import bans.
- **Commits** — conventional-style (`feat(scope):`, `fix(scope):`, `docs:`,
  `test:`, `chore:`), one logical unit per commit.
- **TDD by default**: a failing test first, then the implementation. Configuration
  and prototypes are the exception, but the result is still checked.
- **Real git fixtures in tests**: tests that spin up a real repository (`git
init/add/commit` in tmpdir) get an explicit `describe(..., { timeout: 30_000 })`.
  Under host load such fixtures exceed the 5-second vitest default without a product
  defect — the pattern is `git-discovery.adapter-real-git.test.ts`.
- **Coverage**: `pnpm coverage` gates the packages `{core,detectors,report,history,cli}`,
  the apps `{dashboard,viewer}` and the `tools/` directory (`tools/vitest.config.ts`)
  with thresholds from their `vitest.config.ts` — statements/lines/functions ≥ 90,
  branches ≥ 80; `core/src/domain/**` holds the same bar at the single-directory
  level. New code in these packages must not pull the metrics below the threshold.
  Unreachable defensive code (for example, a `??` fallback after a length check) is
  marked `/* v8 ignore … */` with a written justification — not to inflate
  percentages, but so real uncovered code stays visible.
- **Mutation pilot**: `pnpm mutation` (Stryker, `packages/core/stryker.config.json`)
  mutates `fusion.service.ts` and `masking.service.ts`; a score below 85 returns a
  non-zero code and fails `pnpm mutation` in the full set `pnpm check:full`. Stryker
  runs the tests through the `command` runner (`vitest run` with
  `vitest.mutation.config.ts`, only the tests of those two modules): `vitest-runner`
  10.0.0 on Vitest 5 does not run the tests for most mutants (see
  `docs/evidence/ci-quality-gates.md`). Once upstream fixes it, `vitest-runner` can
  come back. With `perTest` the current runner sees the whole suite as one test.
  Extending the `mutate` list is a separate decision. The `oss` detector's parsing
  and decisions (what counts as a finding) are mutated by a separate command
  `pnpm mutation:detectors` (`packages/detectors/stryker.config.json`, gate
  `break: 90` — by the measurement of 24.12.2026 the minimum is 93.10, the surviving
  remainder are equivalent mutants and Windows-only branches). It is slow, so it is
  not part of `check:full`: run it when you change those rules.
- **Interrupted mutations**: Stryker works in `inPlace` mode, and a hard kill
  (`kill -9`) leaves its mutations behind in `src/`. So commit your edits before a
  run. After an interruption, look at `git diff` and revert only the package you
  checked: `git checkout -- packages/core/src` or `git checkout --
packages/detectors/src`. The command erases all uncommitted edits in that folder.

## Contracts you must not break

- Scan **only git-tracked** files (`git ls-files -s -z`).
- By default excerpts are masked in artifacts and history at a single point
  (`normalizeAll`). `--reveal` is opt-in: the report directory may contain open
  text, while the central history keeps metadata without excerpts. New runs do not
  re-verify findings with a model (old `piReviews` feedback is still read); a separate
  "judge" is not part of the contract.
- `DetectorResult` is a discriminated union (`ok`/`skipped`/`error`); a detector
  never throws outward.
- Child processes — `spawn` without a shell, an env allowlist, timeout→SIGKILL.
- The report dir is `0700`, files are `0600`; `serve` listens on `127.0.0.1` only.
- `ui` listens on `127.0.0.1` only and by default requires a token generated at
  startup; `CODESCAN_UI_TOKEN` sets your own token, `--no-auth` explicitly turns the
  check off. Do not use a public proxy to expose the UI.

## How to add a detector

The main path is described in `docs/architecture/layers-and-extension.md` ("How to
add a check"): an adapter of a ready analyzer in `packages/detectors/src/<name>/`.
`customDetectors` for a command or HTTP service is an optional extension. Both
paths use the `Detector` port. A custom stream needs no pipeline change; a new
built-in stream touches several files — the list is in
`docs/architecture/layers-and-extension.md`.

## The change process (OpenSpec)

A behavior change → a delta spec in `openspec/changes/` → implementation → move the
requirements into `openspec/specs/` and delete the plan → `pnpm spec:check` green.
The current source of requirements is `openspec/specs/`. Big decisions are recorded
as ADRs in `docs/adr/` (the template is in `docs/adr/README.md`).

## Documents must not go stale

Checks catch code, format and language, but not stale meaning. So:

- Removed a feature, stream or term: find it in `README.md`, `ONBOARDING.md`,
  `docs/*.md`, `SECURITY.md` and this file, delete the explanations (one line with
  an ADR link is allowed) and add the name to `docs/removed-terms.txt`.
  `pnpm repo:lint` fails if the term stays in a paragraph without an ADR link.
- Added a feature, stream or screen: name it in `README.md` or the relevant
  `docs/*.md` (what it does) and in `docs/architecture/architecture.md` and
  `docs/architecture/architecture-diagrams.md` (the map and the diagram), update
  the Mermaid diagrams and counters.
- An OpenSpec delta: the last item of `tasks.md` — "documents updated".
- The full set `pnpm check:full` runs audit, scale-smoke, lychee over local and
  external links (including heading anchors), and `pnpm docs:diagrams`.

## Reports and secrets

- Never commit `code-scanner-report-*/`, `*.db`, `.env*` — they are in
  `.gitignore`.
- Never put real secrets/full names/domains into tests, issues, logs — synthetic
  fixtures only (see `packages/e2e/src/build-corpus.ts`).
- For a leak found in a real repository — see `SECURITY.md`.
