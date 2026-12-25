# 0008. Selective Pi mode (`triage`) not accepted

- Status: accepted
- Date: 2026-10-01
- Superseded: 0009 (partially: the consequence about keeping the triage code and demo)

## Context

The `--pi-mode triage` mode was meant to cut Pi spend: the model reads only
groups selected by `agw`/`oss` findings and `laya` scores. The
`triage-benchmark` spec keeps the mode unaccepted until it passes all C9
criteria, including call or token savings and holding confirmed cases at 95 %
of `full` or better. The measurement ran on the tuning part of corpus v2:
100 files, of which 60 labeled cases (20 per category) and 40 clean files.
The held-out part of v2 was not opened; the verdict on C9 criterion 5 stays
open. The results below cover only the tuning part.

Re-measured during independent review:

- `laya` scores do not separate files. The area under the error curve (AUC)
  of the per-file maximum score is 0.389: labeled files score, on average,
  lower than clean ones. That is no better than a random pick. For a 60-vs-40
  sample the value is only about two standard errors below 0.5, so the
  conclusion is not stated any stronger.
- Of the 40 clean files, the maximum score is at least 0.737 (median 0.998),
  none below 0.6. The 60 labeled ones have median 0.990, five files below
  0.3. Any threshold from 0.1 to 0.6 drops at most 7 files, all of them
  labeled.
- `agw` and `oss` findings cover 37 files: 33 labeled and 4 clean. Selecting
  on those alone was clearly insufficient.
- On commit `950819e` triage recall is 49 of 58, i.e. 0.845. Cost per call:
  2 987 tokens for `full` vs 4 880 for triage, i.e. 1.63× more expensive:
  `full` — 100 calls, 200 501 input tokens and 98 235 output; triage — 98
  calls, 304 495 input and 173 746 output.
- The `full` path in Pi did not change between the listed commits: the diff
  between `ab73eb0`, `430e535` and `950819e` over its files is empty. Later
  `full` changed: from `e136c6b` it also numbers the file's lines, so the
  cost figures above belong to `full` without numbering (`pi@0.5.0`).

Not recomputed; quoted from the triage analysis report (outside the repo):

- On `430e535` the cost is 1.41–1.48× higher, recall up to 0.932.
- About 55 % of the recall loss on `950819e` is Pi confirming a first-phase
  finding without a category and emitting no finding of its own; on
  `430e535` this share is 39 %. The phrase "report only independently
  verifiable new findings" in the triage prompt suppresses Pi's own findings
  on lines the first phase already covers.
- 70–75 % of triage's losses vs `full` are not explained by spread: between
  `full` runs the spread is 1.1–2.7 %.
- Estimates of the P1–P3 measures and break-even.

Criterion 1 (recall loss is a consequence of prompt and selection, not noise)
is met with a deviation from the method: there is no `full`-vs-`full` pair on
one SHA, the single such pair includes an invalid run. The other `full` runs
were taken on different SHAs with equal `full`-path code; the CLI
orchestration's effect on `full` is unverified. The conclusion holds: losses
of 7.5 vs 1.6 cases.

## Decision

Triage is not accepted and not reworked. The mode stays experimental and off
by default (`--pi-mode full`); product behavior does not change. The savings
criterion failed: on `950819e` it is unreachable by construction, because the
triage request carries the same file plus first-phase findings and Laya
scores (line numbering from `e136c6b` is in `full` too), and the answer is
`piReviews` assessments; to match `full` on cost one would have to skip Pi on
29–39 % of calls (the analysis report's estimate), and selection by Laya does
not yield that much filtering.

Returning to triage is allowed only after a separate Laya task: calibrating
scores or questions on the tuning part. Preconditions for such a return,
before any triage prompt edits:

- of the 100 files, at least 35 are not selected at one threshold from the
  0.1–0.6 grid (the ceiling is 36 clean: 4 clean files are covered by
  `agw`/`oss`);
- selection loses at most 1 of the 58 cases `full` confirmed;
- the maximum score's AUC is at least 0.9.

The check runs the `laya` stream alone, without Pi tokens. Only then three
triage runs and three `full` runs repeat on one SHA.

## Alternatives

- **P1/P2: drop Laya scores from the request, assessments without a quote.**
  Estimated to cut the gap by 20–47 %, still no parity with `full`, and the
  `detector-pi-agent` spec requires Laya scores in the triage request: one
  would change a spec for a mode nobody accepted.
- **P3: drop the word `new` in the prompt, threshold 0.** Estimated recall
  about 0.98, but cost grows, so the savings criterion stays unmet. The
  effect is unverified on a live run.
- **"Triage = the `full` skill on selected files."** The −2 % savings
  estimate is unmeasured, and `piReviews` are lost that way: first-phase
  assessments would be done by code, not Pi.
- **Delete the triage code (~4.6 thousand lines in `packages/detectors/src/pi`
  and orchestration).** A product-owner decision, separate from this ADR.

## Consequences

- Documentation and help call triage experimental and not accepted per C9;
  there are no savings claims.
- The 2 987 and 4 880 token figures were taken on `pi@0.5.0`. If triage ever
  returns, re-measure `full`'s baseline cost on `pi@0.6.0` (line numbering in
  the `full` request changes it) before any savings conclusion.
- The triage code and the `pnpm demo:triage` demo stay as a measurement tool.
- Corpus v2 is made of documents; on real code Laya may behave differently.
  Unverified; cheap reconnaissance is a `laya`-only run over a real
  repository plus a score histogram (not C9 acceptance).
- The triage backlog task closes with the savings criterion FAIL; the next
  step is a Laya calibration task.
