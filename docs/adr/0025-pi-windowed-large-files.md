# 0025. Pi windows for files beyond the model's context

- Status: accepted
- Date: 2026-10-12
- Superseded: —

## Context

The `pi` stream sent the whole file to the model, with an `N<TAB>` prefix on
every line. Qwen encodes each digit as its own token, so the numbering costs
about 40 % of the tokens: a 462 KB, 10 679-line file takes 155 846 tokens
against a model window of 131 072. The provider answered HTTP 400
`ContextWindowExceededError`, `pi` returned `stopReason: "error"`, the detector
retried the same request three times and recorded `pi-stop-error` — in all
nine runs since 01.10.2026. A 324 KB file (112 933 tokens) fit, but at such a
context the model paraphrased excerpts: in the 12.10 reproduction, 9 of 15
findings failed the verbatim check, and half of the runs ended in
`pi-verdict-invalid` after three full attempts. The most important file of the
audited repository stayed unchecked by `pi`.

The first window version estimated tokens as `round(len/3.5 + lines·1.5)` and
ignored digits. On code the estimate is accurate within ~10 %, but a CSV
export (~630 KB, 82 % digits) split into 5 windows at an estimate of ~48 000
tokens while each window with numbering actually took 160–173 thousand tokens —
more than the model's context; the file got `pi-context-exceeded` in every
run.

## Decision

1. **Windows inside `scanPiFile`, by lines, no overlap.** A file whose
   estimate `round((len − digits)/3.5 + digits + lines·1.5)` exceeds
   `piWindowTokens` (default 48 000) is split greedily by lines; a line longer
   than the window forms a window on its own. The split is a pure function of
   the text and the target, so two runs produce identical windows. A file
   within the target goes as the old single request.
   - A digit (`0–9`) counts as its own token: that is how the Qwen tokenizer
     encodes them. The same estimate packs small files into packages. Measured
     with the Qwen tokenizer: a digits export — 13 windows, max ~69k real
     tokens; code files — the old window count, max ~52k.
   - Alternative: the model's real tokenizer. Rejected: a dependency on and a
     dictionary of one specific model for accuracy that the headroom to the
     context already covers at a 48 000 target.
   - Alternative: windows at the orchestrator level as pseudo-groups.
     Rejected: a group is the unit of cache, resume and coverage; splitting it
     means changing history and the dashboard for one detector.
   - Alternative: overlapping windows. Rejected: duplicate findings at the
     seams and deduplication; a multi-line secret at a seam is still visible by
     its header line.
2. **Absolute numbering and verification over the full text.** A window is
   numbered from its first line's number in the file; the verdict is verified
   against the full text, so a finding's `line` is absolute without shifting.
   The skill explains to the model that a block may be a window.
   - Alternative: numbering from one and shifting after verification. Rejected:
     two spots for an off-by-one and a mismatch with what the model sees.
3. **Fail-closed and sequential windows.** The first window with `error` ends
   the file with that code, the rest are not called; `usage` is the sum of the
   completed calls, `piCalls` counts one file, `piAttempts` counts all window
   calls. All windows `ok` → findings are merged and a `pi-windowed`
   diagnostic with the window count is added. Clarification 2026-12-08:
   findings of already-verified windows come back together with the file
   error; the file still does not count as checked.
   - Alternative: parallel windows. Rejected: bypassing the `--pi-concurrency`
     semaphore — one file would raise several `pi` processes over the limit.
   - Alternative: `ok` with the successful windows' findings and a note about
     the failed one. Rejected: `checked` would stop meaning "the whole file was
     checked".
4. **`pi-context-exceeded` without retries.** The provider's error text is
   matched against a fixed pattern (`ContextWindowExceededError`, `maximum
context length`); a match gives a one-shot code, like `pi-stop-length`. The
   text itself is copied nowhere.
   - Alternative: adaptively halve the window on overflow. Rejected: at a
     48 000 target and the digits-aware estimate (on code it is too low by at
     most ~10 %, on a digits export the headroom to the context is nearly 2×)
     window overflow is practically excluded.
   - Alternative: never read the provider's text. Rejected: overflow would be
     indistinguishable from a network error and would be retried three times.
5. **`piWindowTokens` is a trusted key, hashed only when set explicitly.** The
   repository config ignores it (a wider window — a higher paraphrasing risk).
   The default is set not by the context window but by the measured quoting
   degradation: at 48 000 the model quotes verbatim, at 113 000 it does not.
   - Alternative: a share of the profile's `contextWindow`. Rejected: the bound
     is set by the model's behavior, not its context.
6. **Version `pi@0.9.0`.** The evidence contract changes (a file may be checked
   by several calls) and the skill text changes; the old version's results are
   not reused from the cache — one one-time miss.

## Consequences

- A 462 KB code file goes in four windows, a 324 KB one in three; a 630 KB
  digits export in thirteen (~840k tokens per run instead of an error); the
  other files of the same repository are unchanged.
- Retrying a file with a failed window pays for all windows: a per-window
  cache is a separate improvement.
- The quoting-quality knee between 48 and 113 thousand tokens is unmeasured;
  the default can be moved by a key without changing the contract.
- The contract — `openspec/specs/detector-pi-agent-windows/spec.md` ("Group
  whose token estimate exceeds the limit", "A file is checked only by all its
  windows", "Model context overflow is not retried") and
  `openspec/specs/cli-contract-config/spec.md` (`piWindowTokens`).
