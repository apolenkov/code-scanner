# 0022. A cheap "definitely clean" filter before the model: measured, not adopting

- Status: accepted
- Date: 2026-10-06
- Superseded: —

## Context

The proposal was to cut off, before `pi`, files that provably hold no
candidates (regexes plus entropy), so their review needs no payment. Such a
filter would only ever be allowed to exclude a file, never to confirm a
finding, and any doubt would send the file to review (fail-open).

Before implementing, a rule prototype was built and run over real repositories
(git-tracked text files up to 256 KiB). The candidate rule fires on any of:
Cyrillic; confidentiality markers; a keyword with an assignment (`password`,
`token`, `secret` and the like); known key prefixes (`AKIA`, `ghp_`, `xox`,
`sk-`, `AIza`, `eyJ`, `-----BEGIN`, `glpat-`, `npm_`, a URL with credentials);
email; 10 or more digits in a row; a pair of capitalized words; prose of four
or more words in a row; a hostname with a known TLD; a token of 20+ characters
with Shannon entropy of at least 3.9 bits per character, or 20+ hex
characters. A file is filtered out when no rule fires. The full measurement
and repeat procedure live outside the repository.

## Decision

The filter is not adopted and not written: any cheap content filter before the
model (regex, entropy, dictionaries) is excluded as a family of ideas.

The reason is coverage, not price. The filter costs 0.3–0.5 ms per file
against about 110 ms of review per file (measurement
`docs/evidence/direct-model-throughput.md`, concurrency 4): payback by price
with a margin of about ×200. On the verification set the filter dropped only a
small part of files and bytes. The gain was about 1 % of review tokens and
time.

This is not a tuning accident but a consequence of the task's shape:

- The `corporate-sensitive` finding kind is semantic ("non-public business
  information"). Regexes cannot prove the absence of such information.
- Therefore any prose and any Cyrillic must make a file a candidate. This rule
  alone leaves most files as candidates: "prose only" — 356 of code-scanner's
  1239 files, "Cyrillic only" — another 191.
- Weakening this rule breaks fail-open: the filter would start deciding text
  meaning, not the presence of markers.

What did get filtered out: `tsconfig*.json`, `prettier.config.ts`, `.nvmrc`,
`.openspec.yaml`, small TypeScript DTOs. These are small files with a trivial
token share. Data CSVs were also filtered, which is outright dangerous: data
without prose or Cyrillic is exactly what a DLP must look at. So the
conservative rule is not weakened, and an extension- or path-based exclusion
is an operator decision, not a content filter.

## Regression over finding history

All paths with a `flagged` verdict were taken from the central history (152
paths, 107 still readable): the filter dropped none. The check is weak: the
repository holds synthetic fixtures deliberately saturated with candidates. It
confirms no regression on the known, not completeness on the unknown.

## Consequences

- Code, specs and settings do not change. Batch mode and concurrency are
  already on; a repeated pinned run makes no calls (no separate ADR needed).
- Review tokens can be saved further only by a content-hash cache and
  provenance pins, operator-decided path-pattern exclusion (lock files,
  generated code), or lowering the call price itself (the thinking level).
- Returning to the idea is worth it if data appears on repositories with a
  large token share in service files without prose, and only with exclusion by
  file type, not by content.

## Sources

- The measurement report outside the repository: a per-repository table,
  reproduction.
- `docs/evidence/direct-model-throughput.md` (the per-file review price).
