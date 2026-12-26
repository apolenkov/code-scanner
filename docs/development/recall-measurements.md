# Recall measurements on the recall corpus

Part of the [architecture](../architecture/architecture.md).

## The offline `oss` check on the recall corpus

The test `packages/e2e/src/recall/recall-oss.test.ts` is part of the regular
`pnpm test` and never touches the network. It writes the synthetic labeled corpus
(the generator `recall-corpus.ts`, seed `recall-v1`) to a temporary directory, runs
`git init` and a commit in `repo/`, then runs the real `oss` stream (gitleaks `dir`
and `git`, the person-name (FIO) pool) in one process through `runScan` with synthetic
`CORPUS_DOMAINS`. Findings are matched against the labels by `recall-match.ts`, and
`recall-metrics.ts` computes the metrics. The run takes seconds.

The check holds three conditions:

- contract recall over labels whose `expectedBy` contains `oss` equals 1.0;
- no positive found in `oss-baseline.json` is lost;
- the false-positive set (`path:line:kind`, no excerpts) is contained in the
  baseline.

A divergence from the baseline is printed as a diff. The baseline is updated only by
hand: `RECALL_UPDATE=1 pnpm --filter @codescan/e2e exec vitest run
src/recall/recall-oss.test.ts`, after reviewing the diff. Without `gitleaks` in
`PATH` the run fails.

Calibration of `expectedBy` (fixed by a recorded reason; labels are never changed
blindly):

- a binary file with an AWS key: `blobs/archive.dat` — `oss` finds it; the same
  `blobs/archive.bin` gitleaks would skip due to the global extension allowlist, but
  the copy gets the name `archive.bin.codescan.txt`, and the label expects `oss`
  without `knownGap`. The file passes by design, not by luck: its first 16 bytes are
  zero, there is no `application`-type signature at the start (gitleaks skips PE,
  ELF, zip and gzip under any name, verified on 8.30.1). The corpus also contains
  `blobs/bundle.zip` and `blobs/report.docx` (zip without compression, label lines
  are counted inside the file within the archive): gitleaks unpacks them with
  `--max-archive-depth 2`, the docx after renaming to `.docx.zip`;
- cp1251 markers (`legacy/old-memo.txt`) — `oss` finds them, no divergence;
- the Russian negation `не является коммерческой тайной` gives an expected false
  positive `confidentiality-marker`: the marker regex does not understand negation,
  the case is recorded in the baseline;
- six `person-name` false positives on hard negatives (toponyms, street names,
  company names): the regex person-name parser cannot tell them from names, this is the
  expected boundary of the `oss` stream, and they are recorded in the baseline.

## Live Pi recall measurement

`packages/e2e/src/recall/recall-live.test.ts` is not part of `pnpm test`: it is
skipped until `LIVE=1`, `LIVE_PI_PROVIDER_ID`, `LIVE_PI_API_KEY_ENV`,
`LIVE_PI_BASE_URL`, `LIVE_PI_MODEL_ID` and the key variable with that name are set. Run:
`LIVE_PI_PROVIDER_ID=… LIVE_PI_API_KEY_ENV=… LIVE_PI_BASE_URL=… LIVE_PI_MODEL_ID=… <key variable>=… pnpm --filter @codescan/e2e recall:live` (the
script builds the project and sets `LIVE=1` itself). The test writes the same corpus,
runs `git init` and a commit in `repo/` and calls the built CLI twice:
`scan <repo> --streams pi` and `scan <repo> --streams oss,pi`, both with
`--no-fail`. The report is matched against the labels, and per-stream (`oss`, `pi`,
merged) and per-kind metrics with contract recall print to stdout. There are no
thresholds because Pi is stochastic: only a run that does not finish, or where Pi
checked no file at all, fails. For the false-negative breakdown, after each stream's
metrics the test prints the list of missed `internal-domain` cases: case
identifier, path and line, no excerpts. The numbers are entered manually into
`docs/evidence/recall-pi.md`.

## Checking external stream connections

`packages/e2e/src/live-canary.test.ts` checks the connection to the anonymization
gateway and Pi on synthetic text. The run is manual, after configuring the chosen
service: `LIVE=1 pnpm --filter @codescan/e2e test:live`, which collects the file
through `vitest.live.config.ts` (the default config excludes it).
The operator sets the port, address and keys: for the gateway — `AGW_BASE_URL`,
`AGW_API_KEY` and `AGW_USER_ID`; for Pi — the provider and model in the trusted
profile. The regular tests check requests and responses with a stub HTTP client.

## Comparing Pi thinking levels

You need the synthetic `recall-v1` corpus and one OpenAI-compatible gateway. On one
file set you run three `low` runs and two `off` runs, each given a separate data
directory, with the cache and file pre-selection turned off so every run gets the same file
set. The runs are compared per finding kind against the corpus's labeled
expectations, and the three `low` runs are also compared with each other to estimate
model spread. Record recall, time, token spend, errors and retries. The default is
`low`; the operator changes it with the `piThinking` key of the trusted
configuration.

## Comparing Pi concurrency

You need one synthetic corpus and one model configuration; repeat the measurement at
each concurrency value, with a separate data directory, no cache and no
file pre-selection. Record time, call count, token spend and batch-processing errors.
Concurrency depends on the gateway's throughput and the operator's limits.
