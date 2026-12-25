# cli-contract-mask Specification

## Purpose

This spec describes the excerpt mask width flag and key: allowed values, source priority, scope and the effect on hashes and the report.

## Requirements

### Requirement: The excerpt mask width flag and key

`code-scanner scan` MUST accept the flag `--mask-edge <n>`, and the configuration file MUST accept
the key `maskEdge`: the number of visible excerpt characters per edge (spec finding-model, "Excerpt
masking"). The integers 0, 1 and 2 are allowed; the default is 2, which is the previous behavior.

#### Scenario: the flag sets the width

- GIVEN a repository with a 24-character token
- WHEN `code-scanner scan . --mask-edge 0`
- THEN the finding's excerpt in `findings.json` is `… [24]`, and without the flag it stays
  the previous `su…ue [24]`; the other report fields and `summary.json` are unchanged.

### Requirement: Mask width validation and priority

Any other value (negative, fractional, 3 or more, not a number) MUST give exit 2 naming the flag or
the key. The priority MUST stay as before: CLI flag, then config file, then built-in default.

#### Scenario: priority

- GIVEN a trusted `--config` with `maskEdge: 1`
- WHEN `scan . --config c.json`, then 1 applies; with `--mask-edge 0`,
  0 applies; without the flag or key, 2 applies.
- THEN the priority CLI flag > config file > built-in default holds: the values 1, 0 and 2 respectively.

#### Scenario: invalid value

- GIVEN `--mask-edge 3`, `--mask-edge -1`, `--mask-edge 1.5` or
  `--mask-edge abc`; or a `--config` with `maskEdge: 3` or `"1"`
- WHEN arguments or configuration are parsed
- THEN exit 2 naming `--mask-edge` or `maskEdge`, the scan does not start.

### Requirement: Mask width only from an explicit config

`maskEdge` MUST apply only from a file given by an explicit `--config`, including `ui --config`. An
auto-discovered file in the scanned repository MUST ignore it with the same stderr warning as the
other privileged keys. A dashboard request from the browser MUST NOT accept it.

#### Scenario: the repository does not change the width

- GIVEN the target repository has a `code-scanner.config.json` with `maskEdge: 1`
- WHEN `code-scanner scan .` runs without `--config`
- THEN the width stays 2, `maskEdge` is listed in the stderr warning; the same
  file through `--config` applies 1.

### Requirement: Scope of the mask width

The width MUST act on report, history and cache excerpts. It MUST also act on the artifacts that
re-mask the raw value under `--reveal`: the remediation plan, the fix request, SARIF and baseline
keys.

#### Scenario: re-masking under --reveal

- GIVEN `scan . --reveal --mask-edge 0`
- WHEN the report is written
- THEN `findings.json` stores the raw value, while the remediation plan, the fix
  request and SARIF carry `… [N]` with no characters of the value.

### Requirement: Hashes and report format under a mask width

A width other than 2 MUST enter the stream configuration hash and the resume fingerprint: a run
does not take findings of another width from the cache and does not resume them. Width 2 MUST NOT
change any hash, so cache keys and fingerprints of earlier runs stay valid. By default,
`summary.json`, the report format and the history schema MUST NOT change.

#### Scenario: the cache does not mix widths

- GIVEN a run at width 2 filled the cache
- WHEN the same repository is re-run with `--mask-edge 0`
- THEN the excerpts have the new width (`… [N]`), old-width findings are not taken
  from the cache; a run at width 2 afterwards uses the old cache again.

#### Scenario: fingerprints of earlier runs do not change

- GIVEN a configuration without `maskEdge` or with `maskEdge: 2`
- WHEN the stream configuration hash and the request fingerprint are computed
- THEN the values are the same as before the setting existed.
