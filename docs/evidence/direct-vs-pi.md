# Direct model call vs Pi: measurement

Question: does a direct HTTP request to the configured model gain on speed,
tokens or quality over the current path through the `pi` process
(ADR [0019](../adr/0019-pi-as-model-provider.md)).

## Method

- Date: 2026-10-05. Model `model-a`, Pi `1.0.2`, Node v26.10.0.
- Corpus: the measurement stand's deterministic synthetic corpus (the stand was
  removed per ADR 0028, it exists in Git history; `generateCorpus`, seed 2301,
  100 files: 40 sensitive, 40 clean, 20 borderline) with labels outside the
  tree. The labeled 200-case corpus is not in the repository: it is only
  designed so far.
- The unit of measurement — the product's batch mode: 20 packages of 5 files,
  skill `code-secret-scan-batch`, the same input texts and the same response
  parsing (`parsePiBatchVerdict`, `verifyBatchMember`) for both paths.
- Pi path: the product's `runPiMessage` (`pi --mode json -p … --thinking low`,
  ephemeral profile, environment allowlist).
- Direct path: `POST /v1/chat/completions`, one user message (the skill body
  and the same marked-up package text), `reasoning_effort: low`,
  `max_tokens: 32768`. Key from `LLM_API_KEY`.
- 3 rounds over all 20 packages, calls strictly sequential, the path order
  inside a pair alternates. Total 60 calls per path.
- Quality: a file verdict is "marked" when at least one finding's quote is
  confirmed in the file text. Finding agreement by kinds and lines was not
  compared.

## Results

| Metric                           |            Pi |       Direct |
| -------------------------------- | ------------: | -----------: |
| Calls / errors                   |          60/0 |         60/0 |
| Mean call time, s                |          4.77 |         3.85 |
| Median, s                        |          4.27 |         3.84 |
| p90, s                           |          7.54 |         7.02 |
| Three rounds of 20 packages, s   | 113 / 95 / 78 | 84 / 75 / 72 |
| Input tokens (total)             |       126 696 |       95 616 |
| Output tokens (total)            |        64 249 |       69 979 |
| Recall on sensitive (40 files)   |          1.00 |         1.00 |
| Share of clean marked (40 files) |          0.00 |         0.00 |
| Share of borderline marked (20)  |          0.55 |         0.55 |
| Files with an unstable verdict   |             2 |            2 |
| Unrecognized responses           |             0 |            0 |

Paired comparison (one package, one round, 60 pairs): direct is faster in 41
pairs, the median Pi-to-direct time ratio is 1.16, the mean difference is 0.92 s
per call. Pi adds exactly 518 input tokens per call (Pi's system prompt), +33 %
on input; output tokens differ within the reasoning spread (direct averages
1166 per call, Pi 1071).

## Caveats

- Sequential calls from one client; concurrency, key limits and server load
  were not measured.
- A synthetic corpus, not the labeled 200-case corpus; quality is judged by the
  file verdict, not finding precision. The borderline agreement (0.55) and the
  composition of the unstable files indicate equal quality on this corpus, not
  in general.
- One model and one `thinking` level.
- In a trial run on 10 files one direct call ended in a `fetch failed` error
  (TypeError) after 10.5 s; the full run (60 calls) had no errors. Pi gave no
  errors in either run (in the product Pi has retries and a per-file fallback,
  the direct call would need them written).
