# Live Pi recall measurement on the recall corpus

The result of two live runs on 11.10.2026 over the synthetic corpus. Launch:
`LLM_API_KEY=… pnpm --filter @codescan/e2e recall:live` (the script builds the
project and sets `LIVE=1`). The test `packages/e2e/src/recall/recall-live.test.ts`
does not gate thresholds, it prints metrics to stdout; the requirements are in
`openspec/specs/recall-corpus/spec.md`, the requirements "Live Pi recall
measurement", "Live measurement", "Stream metrics" and "Fixation".

## Measurement conditions

| Parameter                         | Value                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| Date                              | 11.10.2026                                                                             |
| Repository SHA                    | `89521dee` on top of main `f6d9f3c8` (private working history, absent in the open one) |
| Corpus seed and generator version | `recall-v1`; 122 files to check, 114 positives, 30 hard negatives, 25 clean            |
| gitleaks version                  | 8.30.1                                                                                 |
| Pi model (`modelId`)              | `model-a`                                                                              |
| Model revision (`modelRevision`)  | `unknown` (the service does not report it)                                             |
| Pi detector version               | `pi@0.7.0`                                                                             |
| Prompt version                    | not recorded by the CLI report; the prompt from `packages/detectors` at the given SHA  |
| Number of runs                    | 2 (each run = `--streams pi` and `--streams oss,pi`, 167 s per pair)                   |
| Classifier (gate)                 | off (`no-address`)                                                                     |

Both runs: `eligible=122 checked=122 errors=0`, i.e. Pi checked every file
without errors.

## Pi metrics (`--streams pi`)

First run.

| Kind                   | TP  | FN  | FP  | recall | precision | contract recall |
| ---------------------- | --- | --- | --- | ------ | --------- | --------------- |
| confidentiality-marker | 13  | 0   | 0   | 1      | 1         | 1               |
| corporate-sensitive    | 12  | 0   | 3   | 1      | 0.8       | 1               |
| credential-secret      | 37  | 2   | 5   | 0.9487 | 0.881     | 1               |
| internal-domain        | 5   | 7   | 0   | 0.4167 | 1         | 0.4167          |
| person-name            | 24  | 0   | 0   | 1      | 1         | 1               |
| personal-data          | 14  | 0   | 3   | 1      | 0.8235    | 1               |
| total                  | 105 | 9   | 11  | 0.9211 | 0.9052    | 0.9375          |

Hard negatives with a hit: `10/30`. False positives in clean files: `0`.

## Per-stream metrics (`--streams oss,pi`)

First run.

| Stream | TP  | FN  | FP  | recall | precision | contract recall |
| ------ | --- | --- | --- | ------ | --------- | --------------- |
| `oss`  | 74  | 40  | 7   | 0.6491 | 0.9136    | 1               |
| `pi`   | 104 | 10  | 7   | 0.9123 | 0.9369    | 0.9286          |
| merged | 113 | 1   | 14  | 0.9912 | 0.8898    | 1               |

The `oss+pi` merge closes almost everything: the single miss is one
`credential-secret`. Second run: merged 113/1/17, recall 0.9912, precision
0.8692.

## Randomness

Pi is nondeterministic, so the measurement repeats: two runs of one corpus with
one seed and one model (`--streams pi`).

| Metric                     | Run 1  | Run 2  | Difference |
| -------------------------- | ------ | ------ | ---------- |
| Pi recall, total           | 0.9211 | 0.8860 | 0.035      |
| Pi precision, total        | 0.9052 | 0.9182 | 0.013      |
| `credential-secret` recall | 0.9487 | 0.9231 | 0.026      |
| `internal-domain` recall   | 0.4167 | 0.2500 | 0.167      |
| false hits in clean files  | 0      | 0      | 0          |

The spread is real: in the `oss,pi` pair the same Pi gave recall 0.9123 and
0.9298. One Pi run of `internal-domain` cannot be called accurate; 1–3
percentage-point differences in overall recall are noise.

## Comparison with the proposed thresholds

The corpus project's thresholds gate nothing (the live test does not run in CI)
and serve as a target.

| Target                            | Met | Comment                                                         |
| --------------------------------- | --- | --------------------------------------------------------------- |
| `credential-secret` recall ≥ 0.95 | no  | 0.9487 and 0.9231; merged with `oss` — 0.9744                   |
| recall on other kinds ≥ 0.85      | no  | `internal-domain` 0.42 and 0.25; other kinds 0.93–1             |
| precision ≥ 0.8                   | yes | total 0.91; per kind the minimum is 0.8 (`corporate-sensitive`) |
| zero false hits in clean files    | yes | 0 in both streams and both runs                                 |

## Conclusions and limitations

- Pi is weakest on `internal-domain` (recall 0.25–0.42): internal domains are
  found reliably by `oss` (recall 1), and the merge has no gap.
- `oss` misses `corporate-sensitive` and `personal-data` entirely (0 of 26),
  Pi finds nearly all of them. The streams complement each other.
- Hard negatives fire for both streams (Pi 6–10 of 30); clean files have no
  false hits.
- The corpus is synthetic and gives an upper estimate, not recall on real code.
  The model revision and prompt version do not reach the CLI report. The
  classifier gate was not measured (later removed, ADR 0028).
- `oss` does not find a binary file holding an AWS key (gitleaks skips binary
  files); for it the contract is empty.

## The domain hint (`pi@0.8.0`)

The reason for the low recall on `internal-domain`: Pi did not receive the
configured domains, and the prompt names only `northwind.example` and
`contoso.example`; the corpus domains are synthetic. In `pi@0.8.0` the
configured domains are passed as a hint in the request (see `SECURITY.md`).
Measurement of 11.10.2026 on the same `recall-v1` corpus, same model, two runs
`--streams pi`:

| Metric                      | `pi@0.7.0` (runs 1 and 2) | `pi@0.8.0`, run 1 | `pi@0.8.0`, run 2 |
| --------------------------- | ------------------------- | ----------------- | ----------------- |
| `internal-domain` recall    | 0.4167 and 0.25           | 1                 | 1                 |
| `internal-domain` precision | 1 and 0.75                | 1                 | 1                 |
| total recall                | 0.9211 and 0.886          | 0.9825            | 0.9825            |
| total precision             | 0.9052 and 0.9182         | 0.9412            | 0.9256            |
| `credential-secret` recall  | 0.9487 and 0.9231         | 0.9487            | 0.9487            |
| false hits in clean files   | 0                         | 0                 | 0                 |

The `oss,pi` pair gave Pi the same values; the stream merge: recall 0.9912,
precision 0.8828 and 0.8898 in two runs. The goal (`internal-domain` recall not
below 0.8 at overall precision not below 0.9) is reached for the `pi` stream;
the `oss,pi` merge has overall precision 0.88–0.89 because of `oss` false
positives.

Limitations:

- The hint works only for domains set in configuration (seed, `--domains-file`,
  `NO_PROXY`). An internal domain outside the list Pi still will not recognize.
- The hint's list is capped at 50 domains and truncated alphabetically, not by
  priority: with a long `NO_PROXY` some domains may drop out (a stderr warning
  names the count).
- The package token budget (`PI_BATCH_SKILL_OVERHEAD_TOKENS`) was measured
  before the hint and does not account for it.
- The corpus is synthetic and the corpus domains are in the hint; on real code
  the estimate is upper-bound.
- The old weak spots remain: `credential-secret` (recall 0.9487, below the
  0.95 target) and false positives on hard negatives (7–9 of 30).
