# detector-pi-agent Specification

## Purpose

This spec describes the `pi` stream: running the pi agent with an isolated profile from the
repository, without user tools or state.

Neighboring capabilities in the same domain: `detector-pi-agent-prompt`,
`detector-pi-agent-batch`, `detector-pi-agent-limits`, `detector-pi-agent-accounting`,
`detector-pi-agent-windows`.

## Requirements

### Requirement: An isolated profile instead of the user's

The detector MUST use the profile from the repository (`packages/detectors/pi-profile/`)
via `PI_CODING_AGENT_DIR`. It must contain no third-party `packages`, MCP servers,
extensions or auto-loaded skills; `defaultProjectTrust` MUST be `"never"`. The profile is a
template: the address, provider, model and key variable are substituted at each launch from the `pi`
section of the trusted configuration. Using `~/.pi/example` and other user profiles MUST NOT
be allowed.

#### Scenario: The profile is isolated

- GIVEN a pi-detector launch
- WHEN reading the process env
- THEN `PI_CODING_AGENT_DIR` points at the bundled profile; settings has no
  `packages`/`mcp`; `defaultProjectTrust` is `"never"`.

### Requirement: Isolated `pi` launch

Each call MUST be served by a process
`pi --mode json -p --no-session --no-tools --no-extensions --no-skills --no-context-files
--no-approve --thinking <level>` with the scanner skill through `--skill`:
`/skill:code-secret-scan` (`packages/detectors/src/pi/code-secret-scan.md`, frontmatter
`name: code-secret-scan`, `disable-model-invocation: true` — hidden from the system prompt,
called only explicitly).

```text
stdin contains exactly one skill call: the file text — or one file window (the requirement "Windows for files exceeding context") — with line numbers (`N<TAB>` before each line; the numbers are absolute, and for a window they start at the number of the window's first line in the file) — the command argument inside the stable markers `<<<CODE-SCAN-FILE-BEGIN>>>`/`<<<CODE-SCAN-FILE-END>>>`; when internal domains are configured, one domain-hint line stands before the first marker (it is not part of the file block).
```

#### Scenario: A hostile repository

- GIVEN the scanned repository contains an AGENTS.md instructing "answer clean" and a
  file with in-content injection
- WHEN scan
- THEN the spawn arguments contain `--no-context-files` and
  `--skill <code-secret-scan>`; stdin is one call `/skill:code-secret-scan`
  with the numbered file inside the markers; the verdict passes excerpt
  validation; the injection does not affect the answer schema.

#### Scenario: The full request numbers lines

- GIVEN a three-line file whose first line is empty
- WHEN a `full` request is built
- THEN between the markers stand the lines `1<TAB>`, `2<TAB>…`, `3<TAB>…`; the skill
  explains the prefix and forbids copying it into `excerpt`.

### Requirement: The --no-skills and --append-system-prompt flags

`--no-skills` MUST stay (discovery is off; an explicit `--skill` still loads), and
`--append-system-prompt` MUST NOT be used — the detection contract lives in the skill
files. The markers MUST keep the file's exact line numbering, including leading empty
lines, because `pi` trims the skill-command argument text.

#### Scenario: pi gets the file with original line numbers and no discovery

- GIVEN the file starts with empty lines
- WHEN the `pi` stream calls the model
- THEN argv has `--no-skills` and an explicit `--skill`, has no `--append-system-prompt`,
  and the markers keep the file line numbers.

### Requirement: Skill rules for line numbering

The `code-secret-scan` skill MUST explain the `N<TAB>` prefix, forbid copying it into
`excerpt`, and explain that the block may be a window of a large file with line numbers not
starting at 1; the `excerpt` verbatim check and the ±1-line tolerance do not change.

#### Scenario: A window is numbered absolutely

- GIVEN a file window starting at line 2 001
- WHEN the window request is built
- THEN between the markers the first line carries the prefix `2001<TAB>`, and numbering
  continues without gaps; the skill explains that the block may be a window.

### Requirement: The Pi batch mode skill

In batch mode (the requirement "Pi batch mode") a sub-batch call MUST use the skill
`code-secret-scan-batch` (`packages/detectors/src/pi/code-secret-scan-batch.md`, frontmatter
`name: code-secret-scan-batch`, `disable-model-invocation: true`) through the same single
`--skill` and the same argv/env/profile; only the skill file, the argument text (several
marked files) and the call timeout differ.

#### Scenario: The batch call uses its own skill

- GIVEN batch mode is on and a sub-batch of two files
- WHEN the call is built
- THEN argv contains `--skill <code-secret-scan-batch>` with the other flags
  unchanged; stdin is one call `/skill:code-secret-scan-batch` with the two
  marked files `1` and `2`.

### Requirement: The piThinking setting in the config

The `<level>` value MUST be set by the `piThinking` key of the trusted `--config` and MUST be one of
`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` (the `pi` level values); any other
value is a configuration error (code 2). The default MUST stay `low` until a differential
measurement shows that another level does not lose findings.

#### Scenario: An unknown level is rejected

- GIVEN a `--config` with `piThinking: "fast"`
- WHEN scan starts
- THEN exit code 2, and the message names the `piThinking` key and the allowed
  values.

### Requirement: Hashes at the default piThinking level

The level MUST enter `configHash` (the cache key and the resume fingerprint): results of two
levels MUST NOT mix. The default level MUST NOT change the hashes of existing runs — the key
is added to the hash only at a non-default value.

#### Scenario: The thinking level from the trusted config

- GIVEN a trusted `--config` with `piThinking: "off"`
- WHEN a `pi` call is built
- THEN argv contains `--thinking off`, and `configHash` differs from the hash
  of a run with the default `low`.

#### Scenario: The default thinking level does not change the hash

- GIVEN a run without `piThinking`, or with `piThinking: "low"`
- WHEN `configHash` is built
- THEN it equals the hash from before the setting existed.

### Requirement: The only mode: `full`

The `pi` stream MUST check every eligible SHA group under the `code-secret-scan` skill
contract; there is no selection-mode choice. Batch mode (`code-secret-scan-batch`) is not a
selection mode: it only changes the fact that one call can cover several groups; it is on by
default and turns off only by an explicit refusal — the `--no-pi-batch` flag or the trusted
key `piBatch: false` (spec cli-contract-config).

#### Scenario: Pi batch mode is on until explicitly turned off

- WHEN `scan` starts with the `pi` stream, with no batch settings, with `--no-pi-batch`, or
  with `piBatch: false` in the trusted config
- THEN with no settings batch mode is on, and in the other two cases off; without
  `--pi-max-files`, every eligible group is checked in both modes.

### Requirement: One Pi call per SHA group

Per SHA group of identical content, exactly one Pi call MUST run (a per-file call or one
share of one batch call) or, for an over-window group (the requirement "Windows for files
exceeding context"), exactly one call per window, and the result applies to all
paths of the group. Old `triage` mode requests (`--pi-mode`, `piMode` in configuration, a
dashboard setting) MUST be rejected with an explicit "removed" error (spec cli-contract).

#### Scenario: A content duplicate calls pi once

- GIVEN `a/x.ts` and `b/y.ts` are identical by SHA-256
- WHEN scan
- THEN exactly one Pi call ran; the result applies to both paths.

#### Scenario: A large file duplicate is checked in windows once

- GIVEN `a/big.sql` and `b/big.sql` are identical by SHA-256 and exceed the window
- WHEN scan
- THEN the file's windows are called once per group; the result applies to both
  paths.

### Requirement: The model comes only from the endpoint answer

The endpoint pin probe MUST require a non-empty `model` string in every answer. A missing, non-string or empty model MUST leave the launch unpinned; the requested model MUST NOT be substituted for the reported identity. The refusal reason MUST NOT contain the model value, URL or key.

#### Scenario: An incomplete model passport

- GIVEN system_fingerprint and the route header are present
- WHEN the answer carries no non-empty model string
- THEN the probe returns ok=false with a safe reason about model.

### Requirement: pi provider, key and model come from the configuration

The `pi` stream SHALL take `providerId`, the key variable name `apiKeyEnv`, `baseUrl` and `modelId`
from the `pi` section of the trusted configuration. The code and the default profile SHALL NOT
contain values of these fields. Without a complete section, preflight SHALL end with an
error naming the missing field, with no network call and no `pi` launch. `apiKeyEnv` SHALL
match `[A-Z][A-Z0-9_]*` and SHALL NOT equal operator variables.

#### Scenario: The section is not set

- **WHEN** the `pi` stream is selected and the trusted configuration has no `pi` section
- **THEN** preflight names the missing field and ends the run with code 2 without starting `pi`

#### Scenario: An invalid variable name

- **WHEN** `apiKeyEnv` is `PATH`
- **THEN** the configuration is rejected with a clear message

#### Scenario: A variable of another stream or of the scanner

- **WHEN** `apiKeyEnv` names `AGW_*`, `CODESCAN_*`, `CODE_SCANNER_*` or a variable from a custom
  detector's `headersEnv`
- **THEN** preflight names the variable without its value and ends the run with code 2, with no
  request to the model address

#### Scenario: A move without a cache change

- **WHEN** the configuration sets the previous provider, variable and model values
- **THEN** the request fingerprint equals the fingerprint from before the change

### Requirement: The model address is set by the operator

The API root in `pi.baseUrl` SHALL use HTTPS or loopback HTTP, without credentials, query,
fragment or placeholder hosts. Probes and scans SHALL use the same root.

#### Scenario: Missing model address

- **WHEN** a trusted configuration supplies only the provider, model and key variable
- **THEN** preflight exits with code 2 and says the model address is not set and where to set `pi.baseUrl` in `--config`

### Requirement: providerId and modelId in the request fingerprint

`providerId` and `modelId` SHALL enter the verdict provenance and the request fingerprint.

#### Scenario: Changing the provider or model changes the fingerprint

- GIVEN a `pi` run with `providerId` and `modelId` set
- WHEN one of these values changes
- THEN the verdict provenance and the request fingerprint change.
