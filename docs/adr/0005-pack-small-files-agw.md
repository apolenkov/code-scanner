# 0005. Packing small files into AGW requests

- Status: accepted
- Date: 2026-09-29
- Superseded: —

Measurements — below; the design is in the `pack-small-files-agw` delta (Git
history, commit `3d284bf`) and the `detector-remote-agw-batching`,
`scan-orchestration-packing` requirements.

## Context

Every identical-content group sent its own AGW request. A million one-line
files produced a million requests, and under high concurrency the service
answered 404 on submit. The field limit is 10 000 characters (ADR 0004), and
a typical small file takes dozens of characters.

## Decision

The owner decided to pack small files of one scan into shared requests; Laya
stays per-item, Pi does not change. The orchestrator plans batches up front
and deterministically (`scan-pack-plan.ts`), the AGW detector concatenates
files and maps entities back by offsets (`agw-pack.ts`, `agw-batch.ts`). A
batch is the unit of admission and of the semaphore; cache, resume and
history stay per-file. An entity that cannot be attributed to one file, and a
batch error caused by content, trigger a re-check of the files one by one.

## Measurements (29.09.2026, working AGW, `--streams agw --no-cache`)

Synthetic: git repositories of one-line files (~30 bytes), 20 files with a
synthetic person name. "Before" — a build without packing, "after" — with
packing.

| Set                      | Mode            | `POST /anonymize` requests |  Time | Findings | File errors |
| ------------------------ | --------------- | -------------------------: | ----: | -------: | ----------: |
| demo (25 files), conc. 2 | before          |                         26 |  84 s |       17 |           0 |
| demo (25 files), conc. 2 | after           |                          5 |   4 s |       17 |           0 |
| 500 files, conc. 2       | before          |                        500 | 134 s |       20 |           0 |
| 500 files, conc. 2       | after (conc. 8) |                          2 |   4 s |       20 |           0 |
| 500 files, conc. 8       | before          |                        500 |  15 s |        6 |         342 |
| 2 000 files, conc. 8     | before          |                      2 000 |  23 s |        1 |       1 871 |
| 2 000 files, conc. 8     | after           |                          8 |   9 s |       20 |           0 |
| 100 000 files, conc. 8   | after           |                        402 | 366 s |       25 |           0 |

- The findings of the demo and the 500-file set match before and after by
  file, kind, line and confidence (comparison of `findings.json`).
- 25 findings over 100 000 files: 20 files with a synthetic person name and 5
  files with `1ntk`-style tokens, which AGW classifies as `ORGANIZATION` both
  here and in per-item mode (verified with 5 requests over those files).
- "Before" at conc. 8 hits the service limit: after 150–160 accepted
  submissions it answers 404 on `POST /anonymize`, files get
  `agw-submit-http`. The baseline at 100 000 files was not run: at conc. 2 it
  is about 7.5 hours.
- Offline control (a local AGW stub, 100 000 files): before — 100 000
  requests, 330 s, RSS 1.30 GB; after — 388 requests, 282 s, RSS 1.16 GB. The
  remaining time goes to the scanner's unchanged group processing.

## Alternatives

- Packing inside `scan()`: the batch never exceeds the semaphore slot count,
  the order is nondeterministic.
- A shared collector members join themselves: every exit path must withdraw
  the member, otherwise the batch hangs.
- A packing flag in the CLI: not needed; comparison against the old behavior
  is a build of the previous commit.

## Consequences

- The request count grows with text volume: 2 000 files — 8 requests instead
  of 2 000, 100 000 files — 402 requests.
- The detector version does not change, the cache stays valid.
- The AGW result for a file can depend on its request neighbors; the risk is
  reduced by re-checking the affected files.
