# detector-pi-agent-accounting Specification

## Purpose

This spec describes counting Pi attempts and tokens. It is split out of
`detector-pi-agent`; the shared domain requirements live there.

## Requirements

### Requirement: Counting Pi attempts and tokens

The usage totals MUST count separately the files that called Pi (`piCalls`) and the model
calls including retries (`piAttempts`); `piTokens` MUST sum the tokens of all attempts. A
file checked in windows (the requirement "Windows for files exceeding context")
MUST count as one in `piCalls`, and the calls of all its windows and their retries — in
`piAttempts` and `piTokens`.

#### Scenario: A retry after an invalid verdict

- GIVEN an answer with invalid JSON and a second attempt that succeeds
- WHEN totals are computed
- THEN `piCalls` is 1, `piAttempts` is 2, and the tokens include both attempts.

#### Scenario: The retry budget is spent

- GIVEN every attempt ends with `stopReason` `error`
- WHEN the budget is spent
- THEN a DetectorResult `error` with the code `pi-stop-error`, with the tokens of all
  attempts counted.

#### Scenario: Windows count as one file

- GIVEN a three-window file whose second window needed a retry
- WHEN totals are computed
- THEN `piCalls` is 1, `piAttempts` is 4, and `piTokens` is the sum of all four
  calls.

### Requirement: Summing usage across message_end events

The shared parser of normalized Pi events MUST sum the usage of all `message_end` events
with `message.role=assistant` inside the received output of one launch, including completed
answers with an error before an internal retry. The text, model and stop reason MUST be
taken from the last completed assistant answer. Events of other roles, `message_update` and
`turn_end` MUST NOT be added to the usage total or replace the last answer.

#### Scenario: A retry when no completed answer exists

- GIVEN the process exited with code 0 without a completed assistant answer, and the
  second attempt returned a valid verdict
- WHEN totals are computed
- THEN the result is `ok`, `piAttempts` is 2, and the tokens include both attempts.

#### Scenario: Several answers inside one launch

- GIVEN completed assistant answers with tokens 23/3, 49/4 and 83/6, plus tool, user and
  repeated state events
- WHEN the parser processes the received output of one process
- THEN the usage is 155 input and 13 output tokens, and the text, model and stop reason
  belong to the last assistant answer.

### Requirement: Computing input tokens of a Pi answer

For each answer the parser MUST compute input as the sum of `usage.input`,
`usage.cacheRead` and `usage.cacheWrite`; downstream aggregators MUST use this precomputed counter without
adding the cache again. The `cacheWrite1h` and `reasoning` subsets, and the `totalTokens`
aggregate, MUST NOT be added separately.

#### Scenario: Cache enters input tokens once

- GIVEN a `pi` answer with `usage.input`, `cacheRead` and `cacheWrite`
- WHEN the answer is parsed
- THEN input tokens equal the sum of these three, and `cacheWrite1h`, `reasoning` and
  `totalTokens` are not added separately.

### Requirement: Invalid usage components count as zero

A missing or invalid component MUST count as zero; the final total MUST pass the same
non-negative safe-integer check and MUST count as zero on failure. Retries MUST stay within
`PI_VERDICT_MAX_ATTEMPTS` attempts in total for the codes `pi-verdict-invalid`, `pi-no-message`,
`pi-stop-error`, `pi-stop-aborted`, `pi-stop-other`; attempt tokens MUST be summed.

#### Scenario: A broken counter counts as zero, retries are bounded

- GIVEN `usage` is missing a component or has a negative one, and the verdict is wrong again
  and again
- WHEN the `pi` stream checks the file
- THEN the component counts as zero, there are no more than three attempts, their tokens are
  added, and the result is a `pi-verdict-invalid` error.

### Requirement: Single-attempt Pi error codes

The codes `pi-stop-length`, `pi-context-exceeded`, `pi-timeout`, `pi-exit`,
`pi-spawn-failed`, `pi-output-overflow` MUST stay single-attempt: the same input and the
same token limit reproduce `length` and context overflow, and a retry only multiplies the
cost. After a cancellation (`signal.aborted`) a retry MUST NOT start.

#### Scenario: A length cut-off is not retried

- GIVEN the first attempt ends with `stopReason` `length` or `max_tokens`
- WHEN the detector decides whether to retry the call
- THEN no retry starts: one Pi call, a DetectorResult `error` with the code
  `pi-stop-length` and the tokens of that attempt.

#### Scenario: Context overflow is not retried

- GIVEN the first attempt ends with `stopReason` `error` and provider text about context
  overflow
- WHEN the detector decides whether to retry the call
- THEN no retry starts: one Pi call, a DetectorResult `error` with the code
  `pi-context-exceeded` and the tokens of that attempt.

#### Scenario: Cancellation and single-attempt codes

- GIVEN a `pi-exit`, `pi-timeout`, `pi-spawn-failed` or `pi-output-overflow` failure, or a `signal` abort after a failed attempt
- WHEN the detector decides whether to retry the call
- THEN no retry starts.

#### Scenario: Cache enters the full token volume

- GIVEN a normalized Pi answer with `input=100`, `cacheRead=50`, `cacheWrite=25`,
  `output=20`
- WHEN the shared parser builds the token usage
- THEN input is 175 and output is 20; with three answered attempts the total is 525 input
  and 60 output tokens.
