# detector-custom Specification

## Purpose

This spec describes the `custom` stream: user detectors from the configuration, and the wire
formats for running external commands and HTTP endpoints.

## Requirements

### Requirement: A custom detector is declared in the configuration

A user check MUST attach without code changes: the `customDetectors` section in
`code-scanner.config.json` declares a `command` or `http` detector; the shared adapter
`packages/detectors/src/custom/` implements the `Detector` port and returns
`RawFindingInput` — normalization, masking, attribution, fusion and cache MUST work for it
without extra wiring. This optional extension complements the ready streams `agw`, `pi` and
`oss` and is not enabled by default.

```text
Declaration fields: `id` (unique, becomes the `DetectorId`/`--streams` value), `kind: "command" | "http"`, the endpoint address or the command and args
```

#### Scenario: A user HTTP detector is attached through the config

- GIVEN `customDetectors` declares an HTTP detector with an `id` and a `kindMap`, and its
  `id` is listed in `--streams`
- WHEN a run happens
- THEN the adapter calls the configured endpoint for each file, the answer
  becomes `RawFindingInput`, and the findings merge with the others and get
  this detector's attribution.

### Requirement: The headersEnv and kindMap fields

`headersEnv` (header name → environment variable name; the secret values themselves MUST NOT
be stored in the config; a variable name with the prefix `CODESCAN_` or `CODE_SCANNER_`,
ignoring case, MUST be rejected with the configuration error `headersEnv must not reference
<NAME>` and exit code 2: such variables belong to the tool itself, for example
`CODESCAN_BASELINE_KEY`).

```text
`kindMap` (answer type → `FindingKind`, `*` is the default value), `concurrency` (1..128), `timeoutMs`.
```

#### Scenario: headersEnv references a tool variable

- GIVEN `headersEnv` contains `CODESCAN_BASELINE_KEY` (or `code_scanner_x`)
- WHEN `scan` reads the configuration
- THEN exit code 2, the message `headersEnv must not reference CODESCAN_BASELINE_KEY`, the detector does not start.

### Requirement: Custom detector wire formats

`command`: the full file text goes to the process over stdin → stdout JSONL lines `{kind,
excerpt, line?, confidence?}` — the same format and validation as a pi verdict (an excerpt
MUST be verified against the source text; unverifiable findings are dropped with a
diagnostic). An excerpt made only of whitespace MUST count as an invalid line, just like an
empty one: there is nothing to verify in the file text.

```text
`http`: `POST {path, text}` → `{entities: [{type, original, start?, end?}]}`.
```

```text
`path` is a path relative to the repository root, `text` is the full file text without masking.
```

```text
Data is sent to the endpoint from the config; choosing that endpoint and trusting it is on the config owner.
```

```text
Positions are restored by locating `original` in the file text; `kindMap` maps `type` to `FindingKind` (no key and no `*` — diagnostic `custom-kind-unmapped`, the finding is dropped).
```

#### Scenario: An unverifiable excerpt is dropped

- GIVEN a command detector returned an excerpt absent from the file
- WHEN the answer is normalized
- THEN the finding is dropped, diagnostics `custom-excerpt-dropped`, and the file
  is not an error file.

#### Scenario: A whitespace excerpt does not become a finding

- GIVEN a command detector returned a line whose excerpt is only spaces
- WHEN the JSONL is parsed
- THEN the line counts as invalid (diagnostic `custom-line-invalid`), not as a
  finding that verification would later drop.

### Requirement: Custom stream boundaries

User detectors MUST work on each file separately (pseudo-groups are not passed to them —
`scansSkipped` exists only on first-party adapters). Calls MUST run without a shell, with an
env allowlist (`headersEnv` values), a timeout and an output cap — like pi/agw. For an HTTP
detector, preflight checks endpoint availability, and the scanner sends it the path and the
full file text. A command detector gets the full text over stdin; the scanner does not
restrict the command's network calls.

#### Scenario: A missing env key

- GIVEN `headersEnv` references `CUSTOM_API_KEY`, which is not in the environment
- WHEN preflight runs
- THEN exit 2, and the message names `CUSTOM_API_KEY` and the detector id.

### Requirement: Custom detector availability check

Preflight MUST check endpoint or binary availability and the presence of env keys; an error
is exit 2 naming the config key.

#### Scenario: An unavailable custom detector is named before scanning

- GIVEN the selected custom detector misses a `headersEnv` variable, its
  `endpoint` does not answer, or its command is not in PATH
- WHEN `scan` starts
- THEN exit code 2, and the message names the detector `id` and what is missing.

### Requirement: command detector working directory

The `command` detector process and its probe `command --version` MUST start in the directory
of the `--config` file (the single source of `customDetectors`, trusted by the operator):
relative `command` and `args` resolve against the configuration, not the scanned repository
root and not the launch directory — otherwise an untrusted repository could substitute files
for relative paths, empty `PATH` entries and the tool's configuration auto-discovery.

```text
A configuration inside the scanned repository is an explicit operator trust in its contents.
```

```text
The `gitleaks` and `pi` probes and the `pi` process inherit the launch directory; starting the scanner from inside a repository with a `PATH` containing an empty entry or `.` loses this protection, as for any command in such a shell.
```

```text
`git` runs in the repository directory.
```

#### Scenario: The process does not start in the repository root

- GIVEN a `command` detector, the scanner launched from `/repo`, the configuration
  in `/etc/codescan/`
- WHEN the scanner runs the command for a file
- THEN the command's `process.cwd()` is `/etc/codescan`, not `/repo`.

#### Scenario: The preflight probe does not start in the repository root

- GIVEN a `command` detector, streams `oss` and `pi`, scanning `/repo`
- WHEN preflight runs
- THEN the command probe starts in the configuration directory, the `gitleaks`
  and `pi` probes run without a directory, and `git rev-parse` runs in `/repo`.

### Requirement: http detector errors carry no transport cause

The `custom-http-failed` error MUST contain only a stable scanner code or message (for
example, the response status). The text of the `fetch` failure or response-body read cause
MUST NOT enter the error, because it can repeat the endpoint address with credentials or a
token.

#### Scenario: A transport failure does not reveal the address

- GIVEN `fetch` rejects with an error whose text contains
  `https://user:tok3n@host/check?key=abc`
- WHEN the http detector request runs
- THEN the error has the code `custom-http-failed` and the message `custom-http-failed`.

### Requirement: Custom detector preflight boundaries

Preflight MUST call only detectors whose `id` is selected in `streams`, and MUST NOT check
the `headersEnv` of unselected detectors. A user command probe MUST start in the directory
of the `--config` file, like the detector run itself; the git check MUST stay in the target
directory.

#### Scenario: Unselected detectors are not called

- GIVEN user command and HTTP detectors with `headersEnv` are declared
- WHEN only `oss` is selected
- THEN no user command or address is called, and their keys are not required.

#### Scenario: A relative command is not taken from the target

- GIVEN a same-named relative command exists in the configuration directory and in the
  target repository, and the scanner runs from the target repository
- WHEN preflight of the selected detector starts the command
- THEN the command from the configuration directory runs.

### Requirement: Safe HTTP probe error

The HTTP probe error MUST contain only the address scheme, server name and port (`origin`)
and a stable scanner message; credentials, path, query parameters, fragment and any
transport error cause MUST NOT enter the diagnostic.

#### Scenario: A transport error does not leak address secrets

- GIVEN the detector address carries synthetic credentials, query parameters and a
  fragment, and the rejected request's cause repeats them
- WHEN the HTTP preflight probe fails
- THEN the diagnostic contains only the `origin` and a stable scanner message.

### Requirement: An external abort stops the command start

An external `AbortSignal` MUST interrupt a `command` detector regardless of when the abort
happens. If the signal is already aborted at start time, `runCustomCommand` MUST fail with
`custom-timeout` without spawning a child process. If the abort arrives in the window
between the spawn and attaching the listener, the start MUST be aborted by an explicit
`signal.aborted` check (a listener on an already aborted signal never fires).

#### Scenario: The signal is aborted before the start

- GIVEN `runCustomCommand` with an already aborted signal
- WHEN the call happens
- THEN the error is `custom-timeout` ("aborted"), and `spawn` is not called

#### Scenario: The abort arrives between spawn and attaching the listener

- GIVEN the signal aborts synchronously inside `spawnImpl`
- WHEN `wireRun` attaches the listener
- THEN the start is aborted, the child process gets `SIGKILL`, and the promise rejects

### Requirement: Child process killed with SIGKILL

If the abort arrives in the window between spawn and attaching the listener, the child process MUST receive `SIGKILL`, and the result MUST NOT report success or a normal timeout.

#### Scenario: An abort during the start still kills the process

- GIVEN the abort arrived while the child process was already being created
- WHEN the custom detector starts the command
- THEN the process gets `SIGKILL`, and the result is a `custom-timeout` error with the
  message `custom-timeout: aborted`, not a normal timeout.

### Requirement: Deterministic custom detector version

The custom stream's `Detector.version` MUST be computed from material whose keys
are ordered by UTF-16 code unit (`compareStrings`/`sortedStrings`), and MUST NOT
depend on the host locale, the ICU version or `LC_*` variables. The same config
MUST give the same version (and therefore the same cache key and resume fingerprint)
on any machine.

#### Scenario: Non-ASCII configuration keys

- GIVEN an http config with `headersEnv` `{"ä": "A_KEY", "z": "Z_KEY"}`
- WHEN `Detector.version` is computed
- THEN the key order is `z` before `ä` (code-unit), and the hash does not change
  when the host locale changes.

### Requirement: Rejected HTTP responses release the body

The custom HTTP detector SHALL cancel an unread response body on every rejected HTTP status, including a nonretryable answer and the last retryable attempt. The cancel error SHALL NOT reveal transport messages or replace the safe `custom-http-failed` code.

#### Scenario: A final rejection with an open body

- **WHEN** the endpoint answers 403 or the last 429/5xx with an unfinished body
- **THEN** the body is cancelled before the terminal custom-http-failed return

### Requirement: Unique positions for repeated HTTP entities

A confirmed start/end position SHALL reserve the matching verbatim occurrence for its original. A later entity without a suitable position SHALL take the first free position of the same original, including free positions before an already taken one.

#### Scenario: The confirmed first occurrence

- **WHEN** the same name appears on two lines, the first entity carries correct offsets and the second carries none
- **THEN** the findings take both lines

#### Scenario: Positions arrive out of order

- **WHEN** the first entity confirms the second occurrence, and the next entity carries no offsets
- **THEN** the next entity takes the first free occurrence
