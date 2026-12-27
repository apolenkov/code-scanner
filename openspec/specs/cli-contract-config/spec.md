# cli-contract-config Specification

## Purpose

This spec describes the scanner configuration file: trust in it, bounded reading and the sources of internal domains. It was split out of `cli-contract`; the shared requirements for the area live there.

## Requirements

### Requirement: Trust in the configuration file

An auto-discovered `code-scanner.config.json` inside the scanned repository MUST be treated as
untrusted input: only `schemaVersion`, `concurrency` and `cache.enabled` are applied.

#### Scenario: a repo config changes only the safe settings

- GIVEN the scanned repository contains a `code-scanner.config.json` with `schemaVersion`,
  `concurrency`, `cache.enabled` and other keys
- WHEN `scan` runs without `--config`
- THEN only `schemaVersion`, `concurrency` and `cache.enabled` take effect.

### Requirement: Other keys of an untrusted config

All other keys (`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`, `customDetectors`,
`pi`, `piBatch`, `piBatchMaxFiles`, `piBatchMaxInputTokens`, `piWindowTokens`, `piThinking`, `maskEdge`,
`domainsFile`, `namesFile`, `out`, `cache.dir`) MUST be ignored, and the ignored keys MUST be
listed in a stderr warning. These keys MUST apply only from a file given by an explicit
`--config <path>`.

#### Scenario: ignored keys are named in the warning

- GIVEN the repository's `code-scanner.config.json` sets, for example, `streams` or `out`
- WHEN `scan` runs without `--config`
- THEN the key is not applied and is named in stderr in the line `config warning: ignoring …`;
  the same file passed through `--config` is applied in full.

### Requirement: Removed keys in an untrusted file

The removed keys `laya`, `piMode` and `piTriageThreshold` in an auto-discovered file MUST be
ignored with the same warning and MUST NOT cause an error: a foreign repository with an outdated
config stays scannable. An untrusted config MUST NOT redirect scanner data (changing
endpoints, custom http detectors).

#### Scenario: a hostile repo config is cut down

- GIVEN the target repository has a `code-scanner.config.json` with
  `customDetectors` (kind `command`/`http`), `out`, `piBatch`,
  `domainsFile`, `cache.dir` and the outdated `laya`, `piMode`
- WHEN `code-scanner scan .` runs without `--config`
- THEN the privileged keys are ignored, stderr lists them,
  no command from the config is started;
  allowed keys in a file passed through `--config` are applied
  fully, while the removed `laya`, `piMode` and `piTriageThreshold` there
  end the command with code 2.

### Requirement: No HTTP or modes from an untrusted config

An untrusted config MUST NOT enable unsafe remote HTTP and MUST NOT switch check modes that
affect how files are presented together to the service — the default-on `pi` batching mode
(`piBatch` and its bounds), the big-file window of `pi` (`piWindowTokens`: a wider window means a
higher risk of the model paraphrasing excerpts) and the `pi` reasoning level (`piThinking`: a
weaker level means a higher risk of missing things); an untrusted file can neither enable,
disable nor retune them.

#### Scenario: an untrusted file does not turn off batching

- GIVEN the target repository has a `code-scanner.config.json` with
  `piBatch:false` (and/or reassigned `piBatchMaxFiles`,
  `piBatchMaxInputTokens`)
- WHEN `code-scanner scan .` runs without `--config`
- THEN the mode and bounds resolve from built-in values and trusted
  sources — batching stays on with the default
  bounds, and the keys are listed in the stderr warning.

#### Scenario: an untrusted file does not widen the pi window

- GIVEN the target repository has a `code-scanner.config.json` with
  `piWindowTokens: 200000`
- WHEN `code-scanner scan .` runs without `--config`
- THEN the window resolves from the built-in default, the key is listed in the
  stderr warning; the same file through `--config` applies the value.

### Requirement: Mask width in an untrusted config

An untrusted file MUST NOT set the excerpt mask width (`maskEdge`): baseline keys depend on it,
and at width 0 replacing a value with another of the same length stays suppressed. An explicit
`--config` MUST apply `maskEdge`.

#### Scenario: an untrusted file does not set the mask width

- GIVEN the target repository has a `code-scanner.config.json` with `maskEdge: 0`
- WHEN `code-scanner scan .` runs without `--config`
- THEN the mask width equals the built-in value 2, the key is listed in the
  stderr warning; the same file through `--config` applies 0.

### Requirement: Sources of internal domains

The internal-domain set MUST be built as the union of three sources: the built-in seed
(northwind.example, contoso.example, fabrikam.example) ∪ `--domains-file` ∪ domains derived from
the `NO_PROXY`/`no_proxy` env vars (the system list of internal hosts — the original intent). From
NO_PROXY, the scanner MUST take only values that look like domains/suffixes (after normalizing
`*.` and `.` prefixes); ports, the wildcard `*` and IP addresses MUST be dropped.

```text
The union is deduplicated; the result is visible in the preflight output (a count, not the values).
```

```text
For the `pi` stream the list is additionally passed to the model as a hint (spec detector-pi-agent-prompt, "Configured internal domains in the Pi request"); values that do not look like a domain are dropped, and the list is truncated to 50, which `scan` warns about in stderr using counts without values.
```

#### Scenario: NO_PROXY extends the seed

- GIVEN `NO_PROXY=localhost,.corp.northwind.example,192.0.2.17:8080`
- WHEN domains are resolved
- THEN `corp.northwind.example` is added to the seed; the IP and localhost are dropped.

#### Scenario: warning about dropped domains

- GIVEN `--streams pi` and a `--domains-file` with a value that does not look like a domain
- WHEN `scan` resolves the input
- THEN stderr has a warning with the count of dropped values without the values themselves.

### Requirement: Bounded reading of the configuration file

The configuration file — auto-discovered and given through
`--config <path>` — MUST be read only as a regular file that is not a
symbolic link and is no larger than 1 MiB; otherwise the CLI MUST exit with
code 2. Reading MUST NOT hang on a named pipe, and the error text
MUST NOT contain the file content.

#### Scenario: a named pipe stands in for the config

- GIVEN `code-scanner.config.json` in the target repository is a FIFO
- WHEN `code-scanner scan .`
- THEN the scan does not hang and ends with code 2, the message does not contain
  data from the pipe.

### Requirement: The scanner configuration file

The CLI MUST support `code-scanner.config.json` (strict JSON, schema-versioned) and the flag
`--config <path>`; without the flag the file MUST be auto-discovered at the root of the scanned
repository.

```text
Fields: `schemaVersion`, `streams`, `concurrency` (`agw`, `pi`, `ossWorkers`, `files`), `maxFileBytes`, `cache` (`enabled`, `dir`), `domainsFile`, `namesFile`, `piMaxFiles`, `piBatch` (boolean, Pi batching mode — on by default, `false` turns it off; only from `--config`), `piBatchMaxFiles` (integer 1..64, default 5) and `piBatchMaxInputTokens` (integer > 0, default 6,000) — the Pi batch bounds, only from `--config`, `piWindowTokens` (integer > 0, default 48,000 — the estimated-token window above which a file is checked by the `pi` stream in windows; spec detector-pi-agent-windows; only from `--config`), `maskEdge` (integer 0, 1 or 2, default 2 — the number of visible excerpt characters per edge; spec finding-model; only from `--config`), `fioTaskTimeoutMs` (the full-name check task deadline in ms, default 30_000), `out`, `customDetectors` (see spec detector-custom), `pi` (`modelRevision`, `routeFingerprint` — operator deployment pins for Pi; both fields are required together, the format is a safe pin identifier; or `pinFromEndpoint` — the literal `true` only, pinning from endpoint data (spec detector-pi-agent-limits), incompatible with the two pins).
```

The priority MUST be: CLI flag > config file > built-in default. Unknown keys, wrong types and
out-of-range values (concurrency 1..128, maxFileBytes > 0, fioTaskTimeoutMs > 0,
piBatchMaxInputTokens > 0, piWindowTokens > 0, maskEdge 0..2) MUST give exit 2 naming the key.

#### Scenario: priority and validation

- GIVEN a `code-scanner.config.json` with `concurrency.pi=2`
- WHEN `code-scanner scan .` without `--pi-concurrency` — 2 applies; with
  `--pi-concurrency 6` — 6 applies; with the key `"concurency"` (a typo)
  or `concurrency.pi=0` — exit 2 with the key name.
- THEN without the flag the config-file value applies, with the flag the flag value, and with an invalid key or value — exit 2 with the key name.

#### Scenario: the dashboard startup config is invalid

- GIVEN `ui --config` names a missing, unreadable or invalid file
- WHEN the dashboard starts
- THEN it exits with code 2 and a configuration error before opening the history store or server.

#### Scenario: batch bounds are validated

- GIVEN `--config` points at a file with `piBatch:false`,
  `piBatchMaxFiles:0` or `piBatchMaxInputTokens:"x"`
- WHEN `code-scanner scan .`
- THEN `piBatch:false` turns the mode off (identity with the old
  per-file behavior); for out-of-range or wrongly typed bound values —
  exit 2 with the key name.

#### Scenario: the pi window is validated

- GIVEN `--config` points at a file with `piWindowTokens:0` or
  `piWindowTokens:"x"`
- WHEN `code-scanner scan .`
- THEN exit 2 with the key name `piWindowTokens`; the value `30000`
  applies and enters `configHash`.

#### Scenario: the mask width is validated

- GIVEN `--config` points at a file with `maskEdge:3`, `maskEdge:-1`,
  `maskEdge:1.5` or `maskEdge:"1"`
- WHEN `code-scanner scan .`
- THEN exit 2 with the key name `maskEdge`; the values 0, 1 and 2 apply.

### Requirement: Removed keys in an explicit --config

The removed keys `laya`, `piMode`, `piTriageThreshold` (ADR 0009) in a file given by `--config`
MUST give exit 2 naming the key and the word "removed", not an unknown-key message. A missing
auto-discovered file is not an error (defaults). A file explicitly given by `--config` and missing
on disk MUST give the CLI user exit 2 with the message `config file
not found` before the scan starts.

#### Scenario: removed configuration keys

- GIVEN `--config` points at a file with `piMode:"full"`, `laya:{}` or
  `piTriageThreshold:0.3`
- WHEN `code-scanner scan .`
- THEN exit 2 naming the key and the word "removed".

#### Scenario: a removed gate section is rejected

- GIVEN a configuration file with a `piGate` section, passed through `--config`
  or sitting in the checked repository
- WHEN a scan is launched
- THEN exit 2 with a message naming `piGate` as an unknown key; the scan
  does not start.

#### Scenario: the explicitly given file is missing

- GIVEN `--config` points at a missing file
- WHEN `code-scanner scan .`
- THEN exit 2, `config file not found` in stderr, the scan does not start.

### Requirement: Operator-selected configuration paths

Relative `domainsFile`, `namesFile`, `out` and `cache.dir` in an explicitly selected
`--config` file MUST resolve against its directory. Relative CLI flags keep their
launch-directory meaning and override file values. Repo-local untrusted path fields remain ignored.

#### Scenario: A config outside the launch directory

- GIVEN an explicit `--config` next to a relative domains file and names file
- WHEN a scan is launched from another directory
- THEN the scanner reads both files beside the config and places a relative `out` there,
  while an explicit CLI output flag retains its launch-directory meaning.
