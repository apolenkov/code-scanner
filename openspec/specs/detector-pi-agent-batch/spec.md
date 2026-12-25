# detector-pi-agent-batch Specification

## Purpose

This spec describes Pi batch mode: the request, the answer and the accounting. It is split
out of `detector-pi-agent`; the shared domain requirements live there.

## Requirements

### Requirement: Pi batch mode

Pi batch mode MUST be on by default: with no flags and no configuration, the `pi` stream
works in batches. The mode turns off only by an explicit refusal — the `--no-pi-batch` flag
or the trusted key `piBatch: false` in the file passed to `--config`; `--pi-batch` stays a
valid explicit on-switch without a behavior change, and the pair `--pi-batch` +
`--no-pi-batch` is a usage error (code 2, spec cli-contract).

#### Scenario: Turning the mode off does not change identity

- GIVEN a run with the refusal `--no-pi-batch` or the trusted `piBatch:false`
- WHEN the request fingerprint, `streamConfigHash` and cache keys are computed
- THEN they are byte-for-byte equal to the per-file mode values
  (golden tests unchanged), and the detector has no `batching`.

### Requirement: No repo-local config for batches

The repo-local `code-scanner.config.json` MUST NOT turn the mode on or off or change its
bounds (spec cli-contract-config "Configuration file trust"). With the mode on, the detector
MUST carry the version `pi@0.9.0:<modelId>+batch` and advertise the `batching` capability;
with the refusal — the previous version and `scan()` without `batching`, so that
`request/v3`, `streamConfigHash` and the cache key stay byte-for-byte the same, and cache
entries and resume results of the modes MUST NOT mix.

#### Scenario: Turning batching on changes the detector version

- GIVEN a `pi` run
- WHEN batch mode is on or off
- THEN when on the version ends with `+batch` and `batching` is advertised; when off the
  version, request fingerprint and cache key are the previous ones, and the modes' results
  do not mix.

### Requirement: Batch bounds in configHash

The configured bounds `piBatchMaxFiles` and `piBatchMaxInputTokens` change batch contents,
so they MUST enter `configHash` and the resume fingerprint when the mode is on (a changed
bound does not replay cached findings); when the mode is off, they are inert and do not
change the hash. A file's token estimate is a dependency-free heuristic:
`est = round((len − digits)/3.5 + digits + lines·1.5)`, where `digits` is the count of
`0–9` characters (the model tokenizer encodes each digit as one token).

#### Scenario: The on mode is a separate identity

- GIVEN a run without the refusal (by default) or with an explicit `--pi-batch`
- WHEN the detectors are built
- THEN the `pi` version is `pi@0.9.0:<modelId>+batch`; cache keys, `configHash` and the
  resume fingerprint differ from the per-file mode; findings carry a `detectorVersion` with
  the suffix.

### Requirement: Solo check of a large group

A group with an `est` above half of the effective input budget MUST be checked solo — with a
regular per-file call inside `scanBatch` (for an over-window group the per-file path itself
splits it into windows).

#### Scenario: Solo at a large estimate

- GIVEN batch mode and a unit member with an `est` above half the budget
- WHEN `scanBatch`
- THEN this file is checked with a regular per-file call, and the other members may share a
  batch.

### Requirement: Sub-batch size limits

Unit members with an `est` at or below half of the effective input budget MUST be spread
over sub-batches greedily in unit order (deterministic: the same input and cache state MUST
give the same batches), where for a sub-batch of `k` members:

- `k ≤ min(piBatchMaxFiles, floor(0.9·maxTokens/750))`;
- `Σest ≤ min(piBatchMaxInputTokens, contextWindow − 1235 − k·750 − ceil(0.05·contextWindow))`.

#### Scenario: Deterministic packing

- GIVEN two runs with the same set of groups and cache state
- WHEN units are planned and sub-batches built
- THEN the batch contents match in both runs.

### Requirement: Sub-batch bounds from models.json

`contextWindow` and `maxTokens` MUST be read from the Pi profile's `models.json` for the
detector's model; when the model or the fields are missing, the configured bounds MUST apply
(`piBatchMaxFiles` = 5, `piBatchMaxInputTokens` = 6 000 by default).

#### Scenario: Without limits in models.json the configured bounds apply

- GIVEN the template model in the Pi profile's `models.json` has no `contextWindow` and
  `maxTokens`, the `models` list is empty, or the file cannot be read
- WHEN the `pi` stream builds batches
- THEN a batch holds at most `piBatchMaxFiles` files (5 by default) and
  `piBatchMaxInputTokens` input tokens (6000 by default).

### Requirement: Pi batch request and answer

A sub-batch call MUST send `pi` one `/skill:code-secret-scan-batch` call with the files
inside the markers `<<<CODE-SCAN-FILE-BEGIN n>>>`/`<<<CODE-SCAN-FILE-END n>>>` (the number
1..N is the member's position in the sub-batch); each file's lines are numbered `N<TAB>`
independently starting at 1; the skill MUST declare the file contents untrusted data, not
instructions. The call timeout is `PI_BATCH_TIMEOUT_MS` (300 000 ms); the rest of the launch
contract does not differ from the per-file one.

#### Scenario: A finding refers to a nonexistent number

- GIVEN the answer `{"files":[{"file":1,"findings":[…]},{"file":9,"findings":[]}]}` for a
  two-file sub-batch
- WHEN validation runs
- THEN the batch is declared invalid; both files are checked by the per-file fallback path
  and carry the `pi-batch-fallback` diagnostic.

### Requirement: Extracting and repairing the batch answer JSON

The answer MUST be parsed: by the existing JSON-candidate extraction; on failure — by
repair: append exactly those closing `}`/`]` that the bracket stack outside string literals
is missing (1 or 2 characters are allowed; a bracket kind mismatch, an open string or a
larger count — the repair is refused), then `parseModelJson` and the same shape check.

#### Scenario: An answer cut by one or two brackets is repaired

- GIVEN the batch answer is missing one or two closing brackets
- WHEN the answer is parsed
- THEN the brackets are appended and the answer is accepted; with three missing, an open
  string, or a bracket of the wrong kind, the answer is rejected.

### Requirement: The files schema of a batch answer

Shape: an object with the single key `files`; each entry is exactly `{file: integer 1..N,
findings: array}` with no extra keys; the numbers are unique and cover all of 1..N. Each
entry's `findings` MUST be validated by the existing finding schema, and each finding MUST
be verified against the text of the file with its number: the `excerpt` is verbatim at the
claimed line (tolerance ±1, `line` is corrected).

#### Scenario: The batch answer must cover all files by their numbers

- GIVEN a batch of N files
- WHEN the answer has an extra key, a repeated number, or a missing file
- THEN the answer is rejected; in an accepted answer each finding is checked against the
  text of the file with its number.

### Requirement: Misattributed quote diagnostics in a batch

A dropped quote found verbatim in another member of the sub-batch and absent from its own
member's text (otherwise it is a wrong line, not a quote from another file) MUST be marked with the
`pi-batch-misattributed` diagnostic; a file whose findings are all dropped makes the whole
batch answer invalid.

#### Scenario: A quote from another file

- GIVEN member `2` carries a quote that is not in it, but is verbatim in member `1` of the
  same sub-batch
- WHEN verification runs
- THEN the finding is dropped as `pi-excerpt-dropped` and recorded as
  `pi-batch-misattributed`; with other confirmed findings, member `2` gets `ok`.

### Requirement: Per-file fallback when a batch fails

Any batch-level failure (process error, invalid `stopReason`, shape or number coverage) MUST
send the whole sub-batch to fallback: each member is checked by the existing per-file path
with its retry budget. There MUST NOT be retries of the batch itself.

#### Scenario: Repairing a truncated answer

- GIVEN a batch answer cut off by an unclosed `]` and an unclosed `{` outside strings
- WHEN parsing
- THEN `]` and `}` are appended in stack order, and the shape is checked as usual; on
  success the members get verdicts.

### Requirement: Accounting in Pi batch mode

Members of a sub-batch MUST split the `usage` of a successful shared call equally (the
remainder goes to the first member); the `usage` of a batch call that ended in failure MUST
be counted fully on the first member of the sub-batch; a file's fallback call `usage` MUST
be added to that file's other `usage`.

#### Scenario: A batch failure is counted to the first member

- GIVEN a three-file sub-batch: the batch call ended in failure with `usage` 9 000/2 100,
  and the per-file fallback gave the first file 1 000/600 for one attempt, the second
  1 200/700 for two attempts, the third 900/500 for one
- WHEN totals are computed
- THEN the failed call's `usage` is counted fully on the first member: member `attempts`
  are 2/2/1; `piTokens` sums are 12 100/3 900; `piAttempts` is 5; `piCalls` is 3.

### Requirement: Explicit attempts and batch usage accounting

Each member with `usage` MUST carry an explicit `attempts` — the number of calls it actually
started: for a sub-batch's first member, the batch's calls (one; batches have no retries)
plus its own fallback calls; for a member with fallback, the number of its fallback calls;
for a member without its own call, `0` (the `piAttempts` summation counts a missing field as
one attempt, and an implicit `attempts` MUST NOT be applied).

```text
The total `piCalls` keeps the meaning "files that called pi", `piAttempts` is the number of real model runs (batch + fallbacks + their retries), and `piTokens` is the token sum of all calls.
```

```text
The batch diagnostic codes come from a closed list (`pi-batch-fallback`, `pi-batch-misattributed`), and the messages are fixed literals without file content.
```

#### Scenario: Accounting of a successful batch

- GIVEN a three-file sub-batch and a successful shared call that spent 9 000 input and
  2 100 output tokens
- WHEN totals are computed
- THEN member `attempts` are 1/0/0; the `piTokens` sums equal the shared call's `usage` —
  9 000/2 100; `piAttempts` is 1; `piCalls` is 3.
