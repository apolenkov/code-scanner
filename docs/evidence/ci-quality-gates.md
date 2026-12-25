# Coverage and the mutation pilot (15.10.2026)

Measurement summary: coverage — on `f4892207`, the mutation pilot — on
`e1ccad1e` (75.29) and `7f23c0cf` (89.41). The numbers come from the
repository's synthetic data; the SHAs are from the private working history, the
run logs live outside the repository.

## Coverage per package

The `pnpm coverage` command (all packages plus `coverage:tools`), thresholds
90/80/90/90 blocking.

| Package   | Statements | Branches | Functions |  Lines |
| --------- | ---------: | -------: | --------: | -----: |
| core      |      96.89 |    89.40 |     97.97 |  97.80 |
| report    |      99.39 |    92.50 |     98.30 | 100.00 |
| history   |      96.87 |    92.50 |     99.30 |  97.23 |
| detectors |      95.14 |    89.02 |     94.58 |  95.73 |
| viewer    |      96.20 |    88.79 |     95.49 |  96.92 |
| dashboard |      95.95 |    88.55 |     95.78 |  96.04 |
| cli       |      93.40 |    86.91 |     95.22 |  94.23 |
| tools     |      97.27 |    88.53 |     99.28 |  97.98 |

Before the work, `tools` coverage was 51/49/45/52, and `dashboard` and
`viewer` had no thresholds.

## Core mutation pilot (Stryker 10.0.0, Vitest 5.0.4)

Result: **PASS** through the `command` runner. First run: **75.29** (255
mutants: 192 killed, 63 survived, all survivors in `fusion.service.ts`,
73.86). After edge-case tests for `fusion` (raw-finding check, optional
fields, output order, excerpt choice, confidence with one detector):
`fusion.service.ts` **88.80** (214 of 241, 27 survived), `masking.service.ts`
100 (14 of 14), total **89.41** (228 of 255). The `fusion` run took 136 s, one
process. The surviving mutants (27 in `fusion`) are not analyzed line by line.

Before the workaround: the standard `vitest-runner` 10.0.0 gave NONPASS, 7.84
(20 killed, 226 survived, 9 no coverage). The reason is not the tests: 223 of
255 mutants had 0 tests executed (`testsCompleted = 0`). `coverageAnalysis`
`perTest` and `all`, disabling `vitest.related`, a separate vitest config and
updating Vitest to 5.0.4 did not help. `--logLevel debug` crashes the runner
itself (cyclic structure when serializing the config). The bug is upstream, no
issue filed.

Workaround: `testRunner: "command"` with
`vitest run --config vitest.mutation.config.ts` (only the two mutated
modules' tests), `coverageAnalysis: "off"`, `inPlace: true`. The score is
built from the test suite's exit code, without per-mutant test selection. The
`break` threshold in CI is 85. Analyzing the `fusion` survivors and extending
the `mutate` list is separate work. The score is conservative: these modules'
tests in other files (orchestrator, cache, resume) are not in the mutation set.
