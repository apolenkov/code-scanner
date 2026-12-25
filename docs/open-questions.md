# Open questions

What remains unknown or unresolved. A closed question moves to an ADR and is deleted
here. The date is when the question was recorded.

## Not measured

- **The lifetime of a `pi` cache entry** (2026-10-07). The version is pinned by
  operator pins or `pi.pinFromEndpoint` (ADR 0023). The scanner warns about a full
  scan older than 35 days. Open: the lifetime of a cache entry, so a silent weight
  swap heals itself without a manual full scan.

- **Batch rollbacks at concurrency 8** (2026-10-06): 24 versus 4 at concurrency 4
  (3.3% of calls, +2.7% input tokens), with no extra errors. The cause is unclear:
  load on the shared endpoint or a concurrency effect. Watch the next runs; no
  analysis spec until the share grows.
- **The `minimal` level and another model** (2026-10-06): `piThinking` is
  configurable, but only `off` against `low` was checked, on one model (the
  comparison procedure is in `docs/development/recall-measurements.md`).
- **Small machines and CI** (2026-10-06): 8 `pi` processes were measured on 14 cores
  (about 0.6 core and 1 GB of memory); 2–4 cores and CI were not tested.
- **Recall on real data** (2026-10-06, refined 2026-12-06): since 2026-10-11 recall
  is measured by the synthetic labeled `recall-v1` corpus
  (`docs/evidence/recall-pi.md`). There is no labeling of real repositories.
- **A synthetic 429 response** (2026-10-06): 429 handling is on the `pi` process;
  the scanner has no separate handling, and there was no reproduction.

## Not done

- **Local demo report screenshots** (2026-12-22).
  `docs/images/demo-before.png`, `demo-after.png`, `demo-report.gif` and
  `demo-report.ru.gif` show the lines `not selected` and `Gate: off`, which the
  current report does not print. Open: take all four files again from the `pnpm
demo:local` reports (needs a build and a browser) and remove the screenshot caveat
  from `README.md`, `README.ru.md`, `docs/guides/usage.md` and `docs/en/usage.md`.
