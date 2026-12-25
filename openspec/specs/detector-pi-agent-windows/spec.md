# detector-pi-agent-windows Specification

## Purpose

This spec describes windows for files over the model context, and context overflow. It is
split out of `detector-pi-agent`; the shared domain requirements live there.

## Requirements

### Requirement: Windows for files exceeding context

A group whose token estimate `est` (the formula of the "Pi batch mode" requirement:
`round((len − digits)/3.5 + digits + lines·1.5)`) exceeds `piWindowTokens` (trusted
`--config`, integer > 0, default 48 000), MUST be checked in windows: a deterministic split
by lines without overlap, each window a separate `pi` call with absolute line numbering, and
excerpt verbatim checking against the full file text.

#### Scenario: The split is deterministic and does not overlap

- GIVEN the same file in two runs
- WHEN windows are built
- THEN the window borders match, each file line is in exactly one
  window, and line order is kept.

### Requirement: Checking a file across all windows

A file MUST count as checked only when all its windows are checked; window findings are
merged. When a window fails, the findings of the checked windows MUST come back together
with the file error. On an abort between windows, the findings of checked windows MUST stay
in the report, the stream for the file MUST get `skipped`, and the result MUST carry
`usage` — the sum of tokens and attempts of the answered windows. Consumers: the `pi`
detector, the cache, the report and the dashboard.

#### Scenario: A large file is checked in windows

- GIVEN a file whose estimate is three times `piWindowTokens`, with a finding
  in the first and the last third
- WHEN the `pi` stream checks the file
- THEN three `pi` calls ran; each carries a block with line numbers
  starting at the window's first line; both findings are confirmed against the
  full file text and are in the result; the result carries the diagnostic
  `pi-windowed` with window count 3; the file's `piCalls` is 1, `piAttempts`
  is 3, and `piTokens` is the window sum.

#### Scenario: A digits file

- GIVEN a file where digits make up most characters (a CSV export), and the
  estimate without counting digits separately is not above `piWindowTokens`
- WHEN windows are built
- THEN digits count as one token per character in the estimate, the file is
  split into windows, and each window estimate, except a one-line window, is not
  above `piWindowTokens`.

#### Scenario: A small file is unchanged

- GIVEN a file with an estimate not above `piWindowTokens`
- WHEN the `pi` stream checks the file
- THEN one `pi` call, and no `pi-windowed` diagnostic.

#### Scenario: A window failure is a file error

- GIVEN a three-window file whose second window returned an invalid verdict three
  times
- WHEN the `pi` stream checks the file
- THEN the file result is `error` with the code `pi-verdict-invalid`, the first
  window's findings are published, the third window is not called, and `usage`
  carries the token and attempt sum of the calls that ran.

#### Scenario: A line longer than a window

- GIVEN a file in which one line alone exceeds `piWindowTokens`
- WHEN windows are built
- THEN that line forms a window of its own, whole; lines are not split.

#### Scenario: An abort between windows

- GIVEN a three-window file with a finding in the first, and a `signal` aborted after the
  first
- WHEN the `pi` stream checks the file
- THEN the second and third windows are not called, the stream for the file is `skipped`,
  the first window's finding is in the report, the result is not cached, and `usage` carries
  the first window's tokens.

#### Scenario: An abort between windows without findings

- GIVEN a three-window file with no finding in the first, and a `signal` aborted after the
  first
- WHEN the `pi` stream checks the file
- THEN the second and third windows are not called, the result is `skipped`
  `pi-scan-aborted`, and `usage` carries the first window's tokens.

#### Scenario: The window key is in the hash

- GIVEN a trusted `--config` with `piWindowTokens: 30000`
- WHEN `configHash` and the resume fingerprint are computed
- THEN they differ from a run with the default; a run with the default does not
  add the key to the hash.

### Requirement: Model context overflow is not retried

If `pi` returned `stopReason` `error` and the provider error text matches the
fixed context-overflow pattern (`ContextWindowExceededError` or
`maximum context length`), the result MUST carry the code `pi-context-exceeded`
from the closed set, a retry MUST NOT start, and the raw error text MUST NOT
enter diagnostics, the report, the history or the output. Consumers: the `pi`
detector, the report, the dashboard and the viewer.

#### Scenario: The overflow is recognized and not retried

- GIVEN the first attempt ended with `stopReason` `error` and provider error text
  about exceeding the maximum context length
- WHEN the detector decides whether to retry the call
- THEN no retry starts: one `pi` call, a DetectorResult `error` with the
  code `pi-context-exceeded` and the tokens of that attempt; the error text is
  not in the result.

#### Scenario: Another provider error stays `pi-stop-error`

- GIVEN `stopReason` `error` with text that does not match the pattern
- WHEN validation runs
- THEN the code `pi-stop-error`, and a retry within budget as before.
