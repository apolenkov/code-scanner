# detector-pi-agent-limits Specification

## Purpose

This spec describes cost and time limits of `pi` calls and cost accounting on failures. It
is split out of `detector-pi-agent`; the shared domain requirements live there.

## Requirements

### Requirement: Cost accounting on retry failure and profile cleanup

If a retry attempt of Pi failed at the process level (timeout, exit code, output overflow),
the error result MUST carry a `usage` with the token sum of the answered attempts and the
number of started processes. A launch interrupted by a timeout MUST end with the
`pi-timeout` error only after the process is closed (SIGKILL after `killGraceMs` — a
backstop), so that the temp profile is removed after the process exits.

#### Scenario: The retry failed with an exit code

- GIVEN the first attempt returned an invalid verdict (100/20 tokens) and the second ended with code 1
- WHEN the file is checked
- THEN the result is a `pi-exit` error with `usage: { input: 100, output: 20, attempts: 2 }`

#### Scenario: The timeout waits for the process to close

- GIVEN the process did not close after SIGTERM
- WHEN the launch timeout expired
- THEN the launch promise waits for `close` and only then rejects with `pi-timeout`

### Requirement: Cost and time limits of `pi` calls

The detector MUST support `--pi-max-files`, a per-call processing deadline, `--pi-concurrency`
(8 by default) and the file limit `maxFileBytes` (detector — 256 KiB, CLI — 1 MiB; a read
file above the limit — `pi-file-too-large`). `--pi-max-files` caps the sorted list of
eligible groups. `summary.json` MUST contain the used token sum and the number of `pi`
calls. A cache hit on `detectorVersion` and model MUST exclude a repeated call.

#### Scenario: A cap by file count

- GIVEN 100 files and `--pi-max-files 10`
- WHEN scan
- THEN pi is called exactly 10 times; the other files have `pi` coverage in the
  technical-skip state (the `technical-skipped` counter).

#### Scenario: A repeat pinned run does not call the model

- GIVEN a trusted `--config` with both pins, and a repository already scanned by the
  `pi` stream
- WHEN the same repository is scanned again unchanged
- THEN the number of `pi` calls and tokens in `summary.json` is 0, and the `pi` coverage
  matches the first run.

### Requirement: Result reuse and deployment pins

Reusing a result between runs is allowed only with a pinned deployment identity: the trusted
`--config` MAY carry a `pi` section with the operator's `modelRevision` and
`routeFingerprint` (both required together); without both pins the provenance stays
`unknown` and the result MUST NOT be read from cache or resume, nor written there (spec
scan-orchestration-cache, pi-result-reuse).

#### Scenario: A mutable revision alias does not pin the result

- GIVEN a trusted `--config` with `pi.modelRevision: "latest"` and a
  `routeFingerprint`
- WHEN the run finishes
- THEN the `pi` result is not written to cache and not read from it on the next run.

#### Scenario: The default pi concurrency is 8

- GIVEN a run without `--pi-concurrency` and without `concurrency.pi` in the config
- WHEN scan
- THEN the `pi` stream runs with concurrency 8; the configuration hash and cache keys do
  not change, because concurrency does not affect the result.

### Requirement: No mutable model aliases

Mutable aliases (`unknown`, `latest`) MUST NOT count as a pinned revision: a result with
them cannot be reused, even if the operator set them explicitly. The pinned identity MUST
include the content hash of the skills this run reads (the single-file skill and, in batch
mode, the batch skill): the `routeFingerprint` in provenance MUST look like
`<operator>+skill.<12 hex sha256>`.

#### Scenario: The route fingerprint carries the skill hash

- GIVEN a pinned route and the skill the run reads
- WHEN the run builds the verdict provenance
- THEN `routeFingerprint` looks like `<operator>+skill.<12 hex>`, and editing the skill
  changes the fingerprint.

### Requirement: The skill hash in configHash

The hash MUST enter `configHash`, the cache key and the resume fingerprint, so editing a
skill MUST make stored results miss without a manual detector version bump. Changing the
detector and model version MUST still change the key.

#### Scenario: Editing the skill invalidates the cache

- GIVEN a pinned run with stored results
- WHEN the skill content changed, while the detector version and pins did not
- THEN the `routeFingerprint` is different, the cache key is different, and results are not
  taken from the cache.

### Requirement: A preflight info line about Pi pins

A run with the `pi` stream MUST, unless both pins are set, say in a preflight info line (like
the other notes), that `pi` results are not reused between runs and how to pin them (the
`pi` section of the trusted `--config`); the line MUST NOT contain pin values, keys or
paths.

#### Scenario: Without pins the operator is warned

- GIVEN a run with the `pi` stream and no `pi` section in `--config`
- WHEN the run starts
- THEN the preflight notes have one line saying that `pi` results are not reused and how to
  pin them; it carries no pin values.

### Requirement: Pinning through pinFromEndpoint

Instead of operator pins, the trusted `--config` MAY carry `pi.pinFromEndpoint: true` (only
the literal `true`; together with `modelRevision` or `routeFingerprint` it is a
configuration error naming both keys; the repository config MUST ignore the key, like the
whole `pi` section).

#### Scenario: Mixing the pinning modes

- GIVEN `pi.pinFromEndpoint: true` together with `pi.modelRevision`
- WHEN the config is read
- THEN a refusal with code 2, and the message names both keys.

### Requirement: The endpoint probe at run start

If, instead of operator pins, the trusted `--config` carries `pi.pinFromEndpoint: true`, then at the start of a `pi` run the CLI MUST make two back-to-back requests `POST {baseUrl}/chat/completions` (the base address from the shipped pi profile, the provider and model id from the `pi` section, the key from `apiKeyEnv`, one answer token, temperature 0) and pin `modelRevision` to the answer's `model` field, and `routeFingerprint` to `<system_fingerprint>+<x-litellm-model-id>`.

#### Scenario: The pins come from the endpoint

- GIVEN a trusted `--config` with `pi.pinFromEndpoint: true`, and an endpoint that answers twice with the same `model`, `system_fingerprint` and `x-litellm-model-id`
- WHEN the repository is scanned twice unchanged
- THEN the second run makes 0 `pi` calls, and preflight reports the pin source `from endpoint` without values.

### Requirement: The two probes must agree

With `pi.pinFromEndpoint: true` both requests MUST give equal values for both fields, and
both values MUST be a valid pinned identity. Any missing field, disagreement or request
error MUST leave the run without pins (provenance `unknown`, no cache read or write) and
MUST be named in one line with a reason without values. Such a run's results MUST enter the
permanent cache only after a re-probe at the end of the run confirms the same values.

#### Scenario: A mutable alias from the endpoint does not pin the run

- GIVEN `pi.pinFromEndpoint: true`, and the endpoint names the model `latest`
- WHEN the run starts
- THEN the run goes without pins and without cache, and one line names the reason without
  values.

### Requirement: Reporting a failed re-probe

If the re-probe does not confirm the same values, a run pinned from the endpoint MUST NOT cache its results, and the output MUST say in one line: with other values — that the endpoint reported a different deployment; with no probe answer — that the deployment is not confirmed, with the same fixed probe reason the run start prints (request failed, refusal, missing field, the two requests disagreed, unusable identifiers). The line MUST NOT contain pin values, keys or addresses.

#### Scenario: The endpoint gives no stable fingerprint

- GIVEN `pi.pinFromEndpoint: true` and an endpoint without `system_fingerprint`, or two
  requests that gave different values
- WHEN the run starts
- THEN the run goes without pins and without cache, and one line names the reason (the
  fingerprint was not obtained, or the endpoint load-balances) without values.

#### Scenario: The fingerprint changed during the run

- GIVEN a run pinned from the endpoint and an end-of-run probe that gave other values
- WHEN the run finishes
- THEN this run's results are not written to the permanent cache, and one output line says
  the endpoint reported a different deployment; it carries no values.

#### Scenario: The end-of-run probe did not answer

- GIVEN a run pinned from the endpoint and an end probe that gave no values: the request
  failed, or the two requests disagreed (the endpoint load-balances), or the answer has no
  `system_fingerprint`
- WHEN the run finishes
- THEN this run's results are not written to the permanent cache, and one output line says
  the deployment is not confirmed and names the same reason the start-of-run probe prints;
  it carries no pin values, keys or addresses.

### Requirement: The pin source in preflight

The consumer is the operator reading `scan` stdout, to tell a network failure apart from
endpoint load balancing without re-running the probe by hand. Preflight MUST print the pin
source (`from endpoint` or `from --config`) and MUST NOT print the values. Pinning from
endpoint data does not confirm that the weights stayed the same inside the same build (a
residual risk, ADR 0023); a full scan MUST be started with `--no-cache`.

#### Scenario: preflight names the pin source without values

- GIVEN both pins are set to concrete values (not `latest` and not `unknown`) in `--config`
  or were obtained from the endpoint
- WHEN `scan` starts with the `pi` stream
- THEN stdout prints the line `pi pins: from --config` or
  `pi pins: from endpoint (reported by the model server)`, and it carries no pin values.
