# detector-remote-agw Specification

## Purpose

This spec describes the `remote-agw` stream: the asynchronous polling protocol of the
corporate AGW service, the allowed answer shapes and error handling.

Neighboring capability in the same domain: `detector-remote-agw-batching`.

## Requirements

### Requirement: Asynchronous interaction with AGW

The detector MUST send `POST /agw/v1/anonymize` with `{text, options:
{returnAnonymizedMapping:true}}`, poll `GET /agw/v1/anonymize?threadId&taskId`, then get the
result through `GET /agw/v1/threads/{threadId}/mapping`. The `verificationMode` option MUST
NOT be sent: the service sets the verification mode, the detector does not override it.
Authentication: `X-Api-Key` and `X-User-Id`.

#### Scenario: A full cycle over recorded answers

- GIVEN a stubbed `fetch`: submit 202 {threadId,taskId}, poll CREATED→COMPLETED,
  a mapping with two entities
- WHEN detector.scan
- THEN two findings are returned with the kind from `type`; no redirect was
  followed.

#### Scenario: A verification status ends polling at once

- GIVEN a stubbed `fetch`: submit 202 {threadId,taskId}, the first poll
  returns `PENDING_VERIFICATION`
- WHEN detector.scan
- THEN the result is the error `agw-verification-required`; after that poll
  the detector sends no further request to AGW.

#### Scenario: The request does not override the verification mode

- GIVEN a stubbed `fetch` that records request bodies
- WHEN detector.scan submits a chunk
- THEN the `options` of the `POST /anonymize` body has no `verificationMode` field.

### Requirement: AGW base URL and no redirects

The base URL is set by `AGW_BASE_URL` (the requirement "The AGW address comes from the
configuration"); redirects MUST be forbidden. One deadline covers the request submission,
the status polls and the mapping fetch.

#### Scenario: One shared deadline and no redirects on AGW requests

- GIVEN the AGW address is set in `AGW_BASE_URL`
- WHEN the detector submits a chunk, polls the status and fetches the mapping
- THEN every request goes to that address with `redirect: "error"`; when the shared deadline
  expires at any of these steps, the result is the error `agw-deadline`.

### Requirement: Retrying HTTP 429 and 5xx

HTTP 429 and 5xx answers MUST be re-requested with bounded delay and within the shared
deadline. A transport failure without a server answer (connection error, DNS, connection
setup timeout) MAY be re-requested within the same bounded budget and under the same
deadline — the request never reached the server and is safe to repeat; exhausting the budget
gives `agw-fetch-failed`. The codes for the remaining errors are set by the requirement "AGW
error classification".

#### Scenario: 429, 5xx and connection failures are retried, then fail

- WHEN AGW answers 429 or 5xx, or there is no connection
- THEN the request is repeated with a pause; after success the check continues, and after
  the retries are spent the result is `agw-rate-limited`, `agw-server-error` or
  `agw-fetch-failed`.

### Requirement: AGW submit and poll statuses

Waiting statuses: the version 1.0 documentation names `PENDING`, while the live service
returns `CREATED`; both statuses MUST be accepted in the submit response, and `PROCESSING` as
well during polling.

#### Scenario: Both waiting-status names are accepted

- WHEN AGW answers the submit with `PENDING` or `CREATED`, and polling also with
  `PROCESSING`
- THEN the detector keeps polling until `COMPLETED` and gets the findings.

### Requirement: Verification statuses end polling

The verification statuses `PENDING_VERIFICATION`, `VERIFICATION_IN_PROGRESS`, `REJECTED` and
`VERIFICATION_FAILED` in a poll answer MUST end the chunk processing at once with the error
`agw-verification-required`, without further polls: the scanner does not perform manual
verification, and waiting until the poll limit is spent gives nothing. The consumer is the
report user: from the code in `summary.json` they see that manual verification was turned on
for the key, not an anonymous failure.

#### Scenario: Any verification status is visible in the report with its own code

- GIVEN manual verification is turned on for the AGW key
- WHEN polling returns `PENDING_VERIFICATION`, `VERIFICATION_IN_PROGRESS`, `REJECTED` or
  `VERIFICATION_FAILED`
- THEN there are no new requests, and the file carries the code `agw-verification-required`,
  not a generic failure.

### Requirement: Unknown AGW poll statuses

Unknown poll statuses, other than verification statuses and allowed waiting statuses, MUST
give `agw-poll-unknown-status`. The availability check before scanning SHOULD use
`GET /agw/v1/health` without authentication.

#### Scenario: An unfamiliar poll status is an error

- WHEN polling returns an unfamiliar status
- THEN the result is `agw-poll-unknown-status`.

#### Scenario: Availability is checked before the scan

- WHEN `scan` starts with the `agw` stream
- THEN preflight makes `GET <AGW_BASE_URL>/health` without keys.

### Requirement: Allowed empty fields in the answer

`scores:null`, `detectedEntitiesSummary:[]` and `file:null` MUST count as a valid answer
with status COMPLETED (that is how the live service behaves). The mapping MUST keep
`{original, placeholder, type}` for each entity; repeating placeholders MUST NOT overwrite
each other.

#### Scenario: scores null does not break the result

- GIVEN a COMPLETED answer with `scores:null` and an empty summary
- WHEN parsing
- THEN the result is valid; findings are built from the mapping.

### Requirement: Findings come from the mapping

The presence or absence of findings MUST be decided by mapping entries, not by
`detectedEntitiesSummary` or `scores`. AGW returning no replacements MUST NOT count as
proof that a file is clean.

#### Scenario: An empty summary with a non-empty mapping

- GIVEN a COMPLETED with `detectedEntitiesSummary:[]` and a mapping with 1 PERSON
- WHEN scan
- THEN the finding is present.

### Requirement: Restoring finding lines

An entity position MUST be restored by searching `original` in the source text in the order
of `{{TYPE:n}}` in `anonymizedText`. If `original` is not found by an exact search, the
detector MUST run a normalized search. If that also gives no result, the finding is
attributed to the whole file, carries no `span` and gets `confidence:"low"`. Silent dropping
MUST NOT be allowed.

#### Scenario: A repeated name

- GIVEN `Иванов` ("Ivanov") appears 5 times; AGW replaced 2 occurrences
- WHEN positioning runs
- THEN the findings get the line ranges of the correct occurrences, or they are attributed
  to the whole file with low confidence.

### Requirement: Access keys and caching

The keys `AGW_API_KEY` and `AGW_USER_ID` MUST be read from environment variables. If at
least one key is missing, preflight MUST say what to configure. `detectorVersion` MUST
include the adapter version and the request parameters.

#### Scenario: A missing key

- GIVEN `AGW_API_KEY` is not set
- WHEN preflight runs
- THEN exit 2 with a message naming the variable to export.

### Requirement: AGW error classification

An `agw` stream error MUST be reported with a code from the closed set. The consumers are
the report user (`summary.json`) and the scan orchestrator: from the code they tell the
reason apart without seeing the server answer. The code MUST be chosen by the HTTP status
alone. An error response body MUST NOT be read, and the status and body MUST NOT enter the
report, diagnostics or logs.

```text
| AGW answer                     | Code                                                               | Retry |
| ------------------------------ | ------------------------------------------------------------------ | ----- |
| 401 or 403 at any step         | `agw-auth`                                                         | no    |
| 429 after retries are spent    | `agw-rate-limited`                                                 | yes   |
| 5xx after retries are spent    | `agw-server-error`                                                 | yes   |
| 400 or 413 at submit           | `agw-submit-rejected`                                              | no    |
| verification status at poll    | `agw-verification-required`                                        | no    |
| other unexpected status        | `agw-submit-http`, `agw-poll-http` or `agw-mapping-http` by step   | no    |
```

If the shared deadline expires during retries, the result MUST be `agw-deadline`.

#### Scenario: A wrong key

- GIVEN a stubbed `fetch`: submit answers 401
- WHEN detector.scan
- THEN the result is the error `agw-auth`; exactly one request was sent.

#### Scenario: Mapping access denied

- GIVEN a stubbed `fetch`: submit 202, poll COMPLETED, mapping answers 403
- WHEN detector.scan
- THEN the result is the error `agw-auth`.

#### Scenario: A service overload

- GIVEN a stubbed `fetch`: submit answers 429 at every attempt
- WHEN detector.scan
- THEN after the retries are spent the result is the error `agw-rate-limited`.

#### Scenario: A server failure

- GIVEN a stubbed `fetch`: submit answers 503 at every attempt
- WHEN detector.scan
- THEN after the retries are spent the result is the error `agw-server-error`.

#### Scenario: Text submission refused

- GIVEN a stubbed `fetch`: submit answers 400 with the body
  `{"message":"text exceeds max length of 10000 characters"}`
- WHEN detector.scan
- THEN the result is the error `agw-submit-rejected`; there is no retry; the response
  body was not read.

#### Scenario: Another status keeps the step code

- GIVEN a stubbed `fetch`: submit 202, polling answers 404
- WHEN detector.scan
- THEN the result is the error `agw-poll-http`.

#### Scenario: The code reaches the report

- GIVEN the `agw` detector returns an error with the code `agw-server-error` and a
  message containing server answer text
- WHEN the scan builds `summary.json`
- THEN the file diagnostic has the code `agw-server-error`; the report has no server
  answer text.

### Requirement: Error codes survive into summary.json

Every code from the table MUST reach `summary.json` without being replaced by a generic
`detector-error`.

#### Scenario: An access refusal keeps its own code

- GIVEN AGW answers 401 or 403
- WHEN the scan reaches the report
- THEN the file diagnostic is `agw-auth`, not `detector-error`; any other code from the
  table is kept as well.

### Requirement: An expired deadline creates no unhandled rejections

The AGW transport MUST park a handler on every HTTP request promise before the cancellation
check: if the shared deadline expired by the time of the step, `abortable` MUST reject with
the code `agw-deadline`, and the request promise MUST NOT stay without a handler. In Node an
unhandled rejection ends the process by default and MUST NOT appear on the expired-deadline
path.

#### Scenario: The deadline expired before the request

- GIVEN the signal is already aborted and `fetch` rejects immediately
- WHEN the request step runs
- THEN the caller gets `agw-deadline`, and no `unhandledRejection` happens

### Requirement: Watching for body failure on cancellation

The shared bounded HTTP reader MUST observe the rejection of an already created read even when the signal was cancelled earlier. The operation MUST keep the controlled cancellation error and MUST NOT leave an unhandled rejection after it returns.

#### Scenario: The signal is cancelled before the reader

- GIVEN a received HTTP body reports a read failure
- WHEN the shared signal was already cancelled before the first reader.read
- THEN a typed cancellation error comes back
- AND the pending read creates no unhandled rejection.

### Requirement: The AGW address comes from the configuration

The `agw` stream SHALL take the base address from the `AGW_BASE_URL` environment variable. The code and default configuration SHALL NOT contain an AGW address. An address outside loopback SHALL use `https`. Without an address, preflight SHALL end with an error naming `AGW_BASE_URL`.

#### Scenario: The address is not set

- **WHEN** the `agw` stream is selected and `AGW_BASE_URL` is empty
- **THEN** preflight reports the missing `AGW_BASE_URL` and makes no network call
