# Code Scanner documentation in English

The normative documentation of this repository is written in Russian: the
requirements in `openspec/specs/`, the architecture, the threat model and the
decision records. This directory is a maintained English layer for readers who
do not read Russian. It condenses the Russian documents. Where the two differ,
the code and the Russian text win.

| English document                        | What it covers                                                     | Russian source                                                       |
| --------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| [Usage](usage.md)                       | Setup, commands, flags, configuration trust, exit codes, reports   | [docs/guides/usage.md](../guides/usage.md)                           |
| [Architecture](architecture.md)         | Data flow, layers, the detector port, caching, reports and history | [docs/architecture/architecture.md](../architecture/architecture.md) |
| [Security model](security.md)           | What counts as a vulnerability and which boundaries enforce it     | [SECURITY.md](../../SECURITY.md)                                     |
| [Decisions](decisions.md)               | One line per architecture decision record, with the outcome        | [docs/adr/](../adr/README.md)                                        |
| [How it was built](how-it-was-built.md) | Agents, public history, decisions that changed direction           | [docs/how-it-was-built.md](../how-it-was-built.md)                   |

## Measurements

[Scanner comparison](../evidence/scanner-comparison.md) (in Russian): the `oss`
stream next to gitleaks and trufflehog on the labelled synthetic corpus, with the
command that reproduces the numbers.

## What the checks guard

- `pnpm lang:check` fails when a file in this directory contains Cyrillic
  letters outside code.
- `tools/docs/docs-en.ts`, part of `pnpm repo:lint`, fails when an ADR file has no
  entry in [decisions.md](decisions.md) or when a flag of `code-scanner --help`
  is missing from [usage.md](usage.md).
- `pnpm docs:stale` reads these files too and rejects removed terms;
  `pnpm docs:links` checks their links.

The checks catch omissions, not wrong prose. The prose is reviewed by hand.

## Where to start

1. Read the project overview in the [README](../../README.md).
2. Run the synthetic demo from [usage.md](usage.md#demo).
3. Read [architecture.md](architecture.md) for the shape of the system and
   [decisions.md](decisions.md) for the measurements behind its choices.
