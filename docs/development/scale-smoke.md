# Scale-smoke

A speed measurement of the local checks: Gitleaks and person-name (FIO) search on a
synthetic Git repository of 5,000 files. AGW and `pi` do not run; no data goes to external
services. The test files' content is identical on every run.

## Run

```bash
pnpm --filter @codescan/e2e scale-smoke   # SCALE_SMOKE=1 vitest run
```

You need `gitleaks` in `PATH`. By the owner's decision of 20 October 2026,
scale-smoke runs in the full local set `pnpm check:full` (the pre-push hook also
runs it when pushing to `main` or falling back to the full set) together with audit
and the documentation checks; the scheduled pipeline is disabled. The check is not
part of the regular `pnpm test`; the command prints JSON with the time, the finding
count and the process's maximum RSS sampled (one poll per 100 ms: short spikes can
fall between samples).

## Budget

A scale-smoke run fails when the measurement exceeds the budget. The thresholds are
the named constants `SCALE_SMOKE_BUDGET` in `packages/e2e/src/scale-budget.ts`, and
`checkBudget` does the check (its quick unit test `scale-budget.test.ts` is part of
the regular `pnpm test`). In `check:full` the step runs in a phase of its own, after
the build consumers and before mutation, which stays alone last; in the push set
only `docs:diagrams` follows it: the budget is a throughput measurement, so it must
not share the runner pool with the test suites.

| Metric                            | Limit             | Reference (worst run below) | Margin |
| --------------------------------- | ----------------- | --------------------------- | ------ |
| Scan time `wallMs`                | at most 15,000 ms | 7,000 ms (23 September)     | ×2.1   |
| Speed `filesPerSec`               | at least 350      | 717 files/s (23 September)  | ×2.0   |
| Sampled max RSS `sampledMaxRssMb` | at most 900 MB    | 404 MB (23 September)       | ×2.2   |

The margin is at least two-fold so a noisy CI runner does not cause false failures;
a real regression is still caught. The error message names the metric, the measured
value and the limit. Change the thresholds only after a new measurement: update the
reference in this file and the constants in `scale-budget.ts` together, keeping the
margin at least ×2. There is no override through environment variables.

## Recorded result

| Metric                     | Value                      |
| -------------------------- | -------------------------- |
| Files in the corpus        | 5,000                      |
| Scanned                    | 5,000                      |
| Findings                   | 1,399                      |
| Corpus generation time     | 4.7 s                      |
| Scan time (`runScan`, oss) | 7.0 s                      |
| Speed                      | 717 files/s                |
| Sampled max process RSS    | 404 MB                     |
| person-name pool workers   | 4 (`defaultWorkerCount()`) |
| Environment                | Node v26.9.0, macOS arm64  |

The corpus: 5,000 TypeScript modules of roughly 40 lines in 50 packages. Some files
contain fictional full names, the domain `internal.example.invalid`, a test
string in a `password` field, or the marker `Коммерческая тайна`.

This result was obtained on 23 September 2026 on Node v26.9.0 and macOS arm64, after
fixing Gitleaks path attribution and limiting reading to Git files. A rerun on the
same machine took 4.4 s with 355 MB of sampled maximum RSS. These two measurements do
not describe performance on another repository or computer.

### Measurement of early candidate `e5b10e50e02ba5e70d3487d320b0ba1c1b2b2735`

On 27 September 2026 the early candidate `e5b10e50e02ba5e70d3487d320b0ba1c1b2b2735`
remeasured the same corpus after moving to immediate grouping of finished reads and
keeping only metadata between passes. One run's result:

| Metric                     | Value                             |
| -------------------------- | --------------------------------- |
| Files in the corpus        | 5,000                             |
| Scanned                    | 5,000                             |
| Findings                   | 1,399                             |
| Corpus generation time     | 4.646 s                           |
| Scan time (`runScan`, oss) | 4.125 s                           |
| Speed                      | 1,212 files/s                     |
| Sampled max process RSS    | 296 MB                            |
| person-name pool workers   | 4 (`defaultWorkerCount()`)        |
| Environment                | Node v26.10.0, macOS 26.6.2 arm64 |
| Gitleaks                   | 8.30.1                            |

Run JSON: `{"corpusFiles":5000,"scannedFiles":5000,"findings":1399,"workers":4,"generateMs":4646,"wallMs":4125,"filesPerSec":1212,"peakRssMb":296,"node":"v26.10.0"}`
(that run still printed the key `peakRssMb`; it is now called `sampledMaxRssMb` — it
is the maximum over samples, not a peak). This is a single measurement of the early
candidate `e5b10e50e02ba5e70d3487d320b0ba1c1b2b2735`, not of the current HEAD, not a
general estimate, and not a statistically significant comparison with the 23 September
results.

### Measurement on Linux in containers

On 11 October 2026 the same corpus (5,000 files, 1,399 findings) was run in Docker on
Apple Silicon (OrbStack, `--cpus=4 --memory=6g`, Node v26.11.1, Gitleaks 8.30.1,
native arm64) in two images. The result stays well inside the budget:

| Image                      | Scan time | Speed         | Sampled max RSS |
| -------------------------- | --------- | ------------- | --------------- |
| alpine (musl, busybox ash) | 2.88 s    | 1,736 files/s | 252 MB          |
| bookworm-slim (glibc)      | 3.11 s    | 1,607 files/s | 315 MB          |

These are single measurements on arm64, not on an x86_64 CI runner, so they do not
replace a run on an x86_64 CI runner. Hosts with an old kernel and their own seccomp
profile were not reproduced in this check. In the same containers (alpine also under
amd64 emulation) the Gitleaks archive tests and the `recall-v1` corpus passed with no
divergence from `oss-baseline.json`; the `ulimit -f` wrapper in Linux `sh` (ash, dash)
caps writing at 96 MiB.
