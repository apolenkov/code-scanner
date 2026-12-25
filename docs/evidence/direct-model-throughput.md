# Direct model call: throughput at the product's concurrency

Measurement of 2026-10-06. Continues `direct-vs-pi.md` and the gate measurement
in `classifier-gate.md`. Those measurements ran sequentially at one model
setting; here we measure what actually decides scan time: concurrency and
`thinking`.

## Method

- Corpus from `direct-vs-pi.md`: seed 2301, 100 files (40 sensitive, 40 clean,
  20 borderline).
- Packing by the product's `packBatchMembers` (at most 5 files and 6000
  estimated tokens): 20 calls per run. Skill `code-secret-scan-batch`, product
  parsing and excerpt verification.
- Concurrency 4 (like `pi-concurrency` in the product). Wall time per run, not
  the sum of calls.
- 6 runs per arm, the first is a warm-up and not counted; the arm order in each
  run is random (fixed seed). Median and interquartile range over 5 runs.
- Machine load before and after each run was recorded (`uptime`): 7.1–10.5. The
  machine was not empty, the arms alternated under the same conditions.
- Models: only the pins `model-a` (Pi's model) and `model-b`. The `chat.*`
  aliases were not taken: without a revision the model swaps silently. The rest
  of the endpoint's 15 models: embeddings, rerankers, OCR and STT.
- Pi in the product talks to `model-a` with `--thinking low`
  (`pi-profile/settings.json`, `piSpawnArgs`): Pi's lag is not the model.

## Result (concurrency 4)

| Arm                         | Wall, s (median, IQR) | Input tokens | Output tokens | Call errors | Recall sensitive | FP clean | Borderline marked |
| --------------------------- | --------------------: | -----------: | ------------: | ----------: | ---------------: | -------: | ----------------: |
| Pi, thinking low (as today) |      28.1 (27.3–31.2) |       42 132 |        22 004 |       0/100 |             1.00 |     0.00 |              0.57 |
| Pi, thinking off            |      13.1 (12.4–14.9) |       41 652 |         5 725 |       4/100 |             1.00 |     0.00 |              0.60 |
| Direct model A, low         |      26.1 (22.7–27.1) |       31 872 |        21 980 |       0/100 |             0.99 |     0.00 |              0.56 |
| Direct model A, off         |      10.9 (10.3–12.6) |       31 312 |         7 707 |       2/100 |             0.98 |     0.00 |              0.62 |
| Direct model B, off         |         8.4 (8.4–8.6) |       31 312 |         7 734 |       5/100 |             0.97 |     0.00 |              0.70 |

Errors here: an answer without a valid verdict (`direct-verdict-invalid`). In
the measurement they were not retried, so for the `off` arms part of the recall
drop is explained by them. The "Direct model A, low" arm gave 0/100 errors and
still recall 0.95 in the warm-up and 0.975 in the fourth run (Pi low: 1.00 in
all): the verdicts came back, the model just did not mark a sensitive file.
That is not a measurement artifact. One arm's noise between runs is unmeasured
(a Pi low vs Pi low run is needed), the significance of the difference is
unknown.

The measurement stand was removed together with the gate (ADR 0028): the
measurement is reproducible only from Git history.

For comparison, the sequential run from the `classifier-gate.md` measurement:
Pi low 95.9 s per 100 files. A separate sequential level check on model A
(1 run): low 100 s, off 39 s; model B: low 230 s, off 24.5 s.

Contributions, descending:

```
Pi low, sequential          95.9 s           how earlier measurements ran
  concurrency 4          -> 28.1 s   (x3.4)  product default, already implemented
  thinking off           -> 13.1 s   (x2.1)  output tokens 22 004 -> 5 725
  direct call, not Pi    -> 10.9 s   (-17 %) input tokens -25 %
```

Transport (Pi vs direct) at equal `thinking`: −7 % at low, −17 % at off. The
gains come from concurrency and `thinking`; replacing Pi saves one process per
call and 518 system-prompt tokens per call and brings little extra speedup.

## Gate, re-measured

`GET /v1/systemone`, 4 questions, 100 files, threshold 0.2: wall 31.8–37.0 s at
concurrency 4 and 33.3 s at concurrency 1 (the gate server handles requests one
at a time), 26 filtered, 0 errors. Machine load at the time was 15–18 (other
people's browsers, an OrbStack VM), so this is not an empty-machine
measurement. But the number matched the `classifier-gate.md` measurement (32.2
s at load 12–14): load does not explain the gate's cost.

The gate's absolute times (and the 32.2 s from `classifier-gate.md`) were taken
on a busy machine and are an upper bound for local steps; the network review was
affected less. At measurement time the gate and review ran strictly
sequentially in the product.

The gate costs 0.33 s per file sequentially, and a review with `thinking off`
at concurrency 4 costs 0.11 s per file. The filter is dearer than what it
filters. A pipeline (the fast stage feeds the deep one as items are ready) does
not hide a 33-second sequential stage behind an 11-second review: the wall is
no less than the larger of the two.

## The "fast model, then strong model" cascade

Not built, and not because of time: the skill returns only findings, no
confidence. "Borderline 0.52–0.70" in the tables is the share of marked files
in the borderline bucket, not model uncertainty; there is no "disputed file"
signal. Building that signal (a second pass with a different prompt, a
probability estimate) is separate work.

## What is not proven

- The corpus is synthetic and rich: recall 1.00 for every arm, no
  discriminating power. The model choice (model A vs model B) and the
  conclusion "`thinking off` does not lower quality" rest on it alone and are
  preliminary. Model B with `off` gives more invalid answers (5/100 vs 2/100).
- There is no labeled corpus with real misses. Checking recall on real data
  stays open.
- Concurrency 8 and key limits were not measured.
- Unchecked: a content-hash cache across scans, a "definitely clean" filter on
  regex and entropy, snippets instead of whole files, the gate's question
  wording, Jev as the fast stage.

## Addition: recall noise and request parity (7 runs, concurrency 4)

The first run is a warm-up. Recall sensitive over runs 1–7:

| Arm                                     | Recall per run              | Missed                                                     | Wall, median | Input tokens |
| --------------------------------------- | --------------------------- | ---------------------------------------------------------- | -----------: | -----------: |
| Pi low                                  | 1, 1, 1, 1, 1, 1, 1         | none                                                       |       28.7 s |       42 132 |
| Direct low                              | 1, 1, 1, 1, 1, 1, 1         | none                                                       |       24.3 s |       31 872 |
| Direct low + Pi's system (1766 chars)   | 1, 1, 1, 1, 1, 1, 1         | none                                                       |       27.2 s |       40 452 |
| Direct low + system + `<skill>` wrapper | 0.975, 1, 1, 0.975, 1, 1, 1 | `svc-config-001.py` (run 1), `svc-config-028.yaml` (run 4) |       23.9 s |       42 092 |

What Pi actually sends was captured with an intercept on a local server: a
system message (Pi's instruction, documentation paths, cwd) and a user message
with the skill body in a `<skill name=… location=…>` wrapper and the line
"References are relative to …".
