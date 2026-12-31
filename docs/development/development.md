# Development

The single local check for code and tests:

```bash
pnpm check
```

It runs `standards:verify` first, then `typecheck`, `lint` (ESLint and the
folder-tree check), `ls-lint`, `spell`, `format`, `layers`, `unused`, `copies`
and `test`. Individual steps in that order:

```bash
pnpm standards:verify
pnpm typecheck && pnpm lint && pnpm ls-lint && pnpm spell
pnpm format && pnpm layers && pnpm unused && pnpm copies
pnpm test
```

Run the additional repository checks separately:

```bash
pnpm spec:check && pnpm repo:lint
```

Before a merge the full local set `pnpm check:full` is required (Gitleaks over the
tree and history, commitlint, audit, formatting, the linter, `ls-lint`, `spell`,
types, `layers`, `copies`, OpenSpec, `repo:lint`, build, CLI smoke, tests with
coverage, mutation, links, diagrams and scale-smoke). Pushing a branch automatically
runs `pnpm check:push` (see `CONTRIBUTING.md`).

- `docs/architecture/architecture.md` — architecture and data flows; layers and
  extension points — `docs/architecture/layers-and-extension.md`.
- `docs/development/scale-smoke.md` — a load measurement of the local checks on a
  synthetic corpus of 5,000 files.
- `docs/development/recall-measurements.md`, section "The offline `oss` check on the
  recall corpus" — how the completeness of the local checks is verified on a labeled
  corpus.
- `docs/evidence/recall-pi.md` — a live Pi recall measurement on the same corpus
  (`LIVE_PI_*` and the key variable, see `docs/guides/usage.md`:
  `pnpm --filter @codescan/e2e recall:live`).
- `docs/development/recall-measurements.md`, section "Checking external stream
  connections" — a live check of `agw` and Pi.
- `CONTRIBUTING.md` — the checks, code rules, change process.
- `SECURITY.md` — report handling and disclosure policy.
- `.env.example` — the streams' environment variables (names only).
