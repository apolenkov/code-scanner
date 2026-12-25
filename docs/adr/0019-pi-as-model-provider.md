# 0019. Pi as the configured model's provider

- Status: accepted
- Date: 2026-10-05
- Superseded: —

The measurement stand is not in the repository: runs on its corpus are
reproducible only from Git history.

## Context

The `pi` stream launches a `pi` CLI process per file or per batch of small
groups and reads JSONL events (`--mode json`). ADR 0010 describes the batch
mode but does not answer the question the owner asked on 2026-10-05: why Pi,
when you could send a direct request to the model. The `code-secret-scan`
skill was "ported from the prototype" into the repository; no "Pi or direct
API" decision was ever made.

Verified against the code (`packages/detectors/src/pi`,
`packages/detectors/pi-profile`):

- Pi is used as tool-less transport: `--no-tools --no-extensions
--no-skills --no-context-files --no-session`, an explicit `--skill` from the
  repository, `--thinking low`.
- The profile in `pi-profile/models.json` already describes the configured
  model as an OpenAI-compatible provider: `api: openai-completions`, baseUrl
  `https://llm.example.com/v1`, key `$LLM_API_KEY`, model `model-a`, window
  131 072, `maxTokens` 32 768. The key already exists and comes from the
  environment; Pi receives it through an allowlist (`LLM_API_KEY`,
  `PI_CODING_AGENT_DIR`, `PI_OFFLINE=1`, `PATH`, `HOME`).
- The `pi` stream is about 20 files: process launch, JSONL parsing, retries,
  batch packing, response repair.

A measurement on 2026-10-05
([`docs/evidence/direct-vs-pi.md`](../evidence/direct-vs-pi.md)) removed the
old NOT VERIFIED mark: a direct request to `baseUrl` with `LLM_API_KEY` works
(HTTP 200, vLLM). What exactly the model's owners have in front of it (which
clients are allowed, whether the key has limits) remains unknown.

## Decision

Keep Pi the single model provider for the `pi` stream. A direct request is not
implemented and no key is requested from the model's owners (the owner's
decision of 2026-10-05: everything is already inside the corporate perimeter,
the gain is not worth the correspondence).

Reasons, backed by code and measurements in the repository:

1. It works and is measured: ADR 0010 and 0011 rest on measurements over Pi
   (`0.99.2`, `model-a`); replacing the calling side would void the
   comparability of those numbers.
2. The launch contract is already safe and verified: spawn without a shell, an
   environment allowlist, an ephemeral profile per process, no tools and no
   user profile (`detector-pi-agent`).
3. Pi takes on skill expansion, `thinking` levels and token accounting (the
   `usage` in JSONL), which the batch planner and retries rely on.
4. The `Detector` port is not tied to Pi: the replacement stays local (see
   below), and the price of waiting is zero — the stream works.

The weak side of the decision, not an argument "for": Pi is an extra process
per call and a dependency on a CLI version. Accepted unless and until this is
measured as the bottleneck.

## Measurement: direct request vs Pi

Product batch mode, 100 synthetic files (corpus `pi-gate-benchmark`, not the
labeled 200-case corpus: that one is only designed so far), 20 packages of 5
files, 3 rounds, 60 calls per path, the same prompt and response parsing.

| Metric                      |          Pi |      Direct |
| --------------------------- | ----------: | ----------: |
| Mean call time, s           |        4.77 |        3.85 |
| Median, s                   |        4.27 |        3.84 |
| Input tokens, total         |     126 696 |      95 616 |
| Output tokens, total        |      64 249 |      69 979 |
| Recall sensitive / FP clean | 1.00 / 0.00 | 1.00 / 0.00 |
| Marked borderline           |        0.55 |        0.55 |
| Call errors                 |           0 |           0 |

The direct call is 10–20 % faster (median ratio 1.16, faster in 41 of 60
pairs; about 0.9 s per call, i.e. about 0.18 s per file) and cheaper on input
by 518 input tokens per call (Pi adds its own system prompt, +33 %). Quality
on this corpus is equal. Caveats: calls were sequential, concurrency and key
limits were not measured; the corpus is synthetic, quality is judged by file
verdict, not finding precision; one model and one `thinking` level; in a trial
run one direct call failed with `fetch failed`.

**Conclusion: do not switch.** A 10–20 % time gain and a third of the input
tokens do not justify re-porting the skill, retries, the per-file fallback,
token accounting and the launch safety checks, and quality is no better. The
"keep Pi" decision stands.

## Conditions under which a direct request would make sense

Revisit the decision (a new ADR, "Superseded: 0019") if any of these holds:

- Pi's process overhead is material relative to model call time on the target
  corpus. The 2026-10-05 measurement gave 10–20 % of time and +518 input
  tokens per call: immaterial at current volumes. Repeat the measurement on
  the labeled 200-case corpus once it exists, and at clearly larger scanning
  volumes (at sequential work the difference is about 0.18 s per file).
- The direct request's verdict quality is no worse than Pi's on the labeled
  200-case corpus at the same `thinking` and limits — otherwise the replacement
  is justified by nothing.
- Pi stopped being maintained, changed its license or the `--mode json`
  contract, or corporate policy banned a third-party CLI on scanning machines.
- A capability Pi lacks is needed: streaming with cancellation on the request
  side, batched or async delivery, `reasoning`/`max_tokens` control outside
  Pi's levels.
- The model's owners change the access method (the key stops being the shared
  `LLM_API_KEY`, different authentication is needed) — then a single
  configuration point is cheaper.

## Alternatives

- **Direct HTTP to `/v1/chat/completions`** (OpenAI-compatible). Pros: no
  process, simpler retries and timeouts. Cons: carry the skill, `thinking`,
  token accounting, response parsing and all launch safety ourselves; the ADR
  0010 and 0011 measurements would have to be re-shot. Not rejected forever:
  see the conditions above.
- **Keep both** (Pi and direct). Complicates `streamConfigHash`, cache and
  resume; justified only after a measurement shows a difference.

## Consequences

- Code and configuration do not change. The measurement is recorded in
  `docs/evidence/direct-vs-pi.md`, reproducible on the `pi-gate-benchmark`
  corpus.
- If a replacement becomes live, the `Detector` port is kept, security (no
  spawn needed, masking, key from the environment only) goes through the
  checklist in `docs/architecture/architecture.md`, and a measurement on the
  labeled 200-case corpus happens before the decision.
- Task criterion 1 is dropped by the owner's decision, criterion 2 is met by
  the 2026-10-05 measurement (see above), criterion 4 is dropped by the "keep
  Pi" decision.
