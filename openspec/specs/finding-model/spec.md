# finding-model Specification

## Purpose

This spec describes the normalized finding and file-verdict model: the field schema, kind groups, deduplication and masking rules.

## Requirements

### Requirement: Normalized finding schema

All detectors MUST return findings that normalize to `Finding`: `{id, paths[], kind,
detectors[], severity, span?, excerpt, confidence, detectorVersion, engines?: ("gitleaks" |
"fio")[], ruleId?: "corp-internal-domain" | "corp-confidentiality-marker", piReviews?[]}`.
`detectors` holds the confirming streams; the optional `engines` holds safe engine identifiers.
For OSS, `gitleaks` and `fio` are allowed.

#### Scenario: serialization schema

- GIVEN a finding from any detector
- WHEN normalization
- THEN the object matches the schema and the JSON round-trip is identical.

#### Scenario: OSS engine

- GIVEN a finding created by Gitleaks or the full-name engine
- WHEN normalization
- THEN `engines` contains `gitleaks` or `fio` respectively, and the finding id
  does not change because of the engine identifier.

### Requirement: Unknown engine of an old finding

A missing field in an old record means an unknown engine and MUST NOT be inferred heuristically.
The optional `ruleId` holds a safe identifier of a built-in corporate rule; only the listed
allowlist values are allowed, and any other source RuleID MUST be dropped during normalization. A
missing `ruleId` in an old or third-party record MUST NOT be restored heuristically. `engines` and
`ruleId` MUST NOT affect `id`.

#### Scenario: a safe rule identifier

- GIVEN an OSS finding from the built-in rule `corp-internal-domain` and a finding
  from a third-party Gitleaks RuleID
- WHEN normalization
- THEN the first keeps `ruleId:"corp-internal-domain"`, the second has the field
  absent, and the finding ids do not change because of the rule identifier.

### Requirement: Stable finding id and line range

`id` MUST be a stable hash (file+kind+line+detector). `span` sets the lines
(`startLine`/`endLine`) and is absent for findings that cover the whole file. The optional
`piReviews` holds Pi review entries (spec detector-pi-agent) and MUST NOT affect `id`.

#### Scenario: a finding id repeats, and a file-level one has no span

- GIVEN two identical raw findings and a finding without a line range
- WHEN they normalize
- THEN the identical ones get one `id`, and the whole-file finding has no `span`.

#### Scenario: Pi reviews do not change the id

- GIVEN a first-stage finding
- WHEN `piReviews` entries are attached to it
- THEN its `id` stays the same.

### Requirement: Finding kind groups

`kind` MUST be one of: `person-name`, `internal-domain`, `credential-secret`,
`confidentiality-marker`, `personal-data`, `corporate-sensitive`, or `agw-entity` for entities
not assigned one of the main kinds. Catalog grouping by `kind` for new runs MUST
produce seven categories. The `classifier-sensitive` kind is retired: the `laya` stream that
assigned it was removed (ADR 0009), new runs do not create it, but readers of history, reports and
cache MUST accept it in old data.

#### Scenario: AGW type mapping

- GIVEN an AGW replacement with `type:"PERSON"`
- WHEN normalization
- THEN `kind:"person-name"`; an unknown type → `agw-entity`.

#### Scenario: the new kinds are complete

- GIVEN findings of every kind
- WHEN the catalog groups by `kind`
- THEN seven categories are visible: the four main ones, `agw-entity`,
  `personal-data`, `corporate-sensitive`.

#### Scenario: a retired kind is readable

- GIVEN the history or report of an old run with a `classifier-sensitive` finding from
  the `laya` stream
- WHEN the history is read, the report opened or exported
- THEN the finding reads without error, keeping its kind and the `medium` level.

### Requirement: Classification of AGW finding kinds

AGW assigns answers with types not covered by the main classification to `agw-entity`; other
streams may assign this kind explicitly in configuration. `personal-data` is personal data beyond
the full name; `corporate-sensitive` is non-public corporate information without a mandatory
confidentiality marker; both kinds are assigned by `pi` stream findings (and by other streams per
their contracts); a publicly available contact MUST be classified as `personal-data` regardless of
context.

#### Scenario: an AGW type outside the main classification becomes agw-entity

- GIVEN AGW returned an entity of a type other than `PERSON`
- WHEN the detector builds the finding
- THEN its kind is `agw-entity`.

### Requirement: Finding severity and confidence level

`severity` MUST be computed deterministically as the greater level between the base severity of
the finding's kind and its `confidence`: `credential-secret` and `confidentiality-marker` have the
base level `high`; `internal-domain` and `corporate-sensitive` — `medium` (the retired
`classifier-sensitive` in old data — also `medium`); `person-name`, `agw-entity` and
`personal-data` — `low`.

#### Scenario: two streams confirm

- GIVEN one span marked by oss-regex and by pi as person-name
- WHEN fusion
- THEN one finding, `detectors:["oss","pi"]`, confidence raised.

### Requirement: Confidence bump on agreement

A match against the name list or confirmation of a finding by another stream raises `confidence`;
after merging findings this confidence cannot be below `medium`. New own `pi` findings MUST be
created with `confidence:"medium"` — the shared severity policy applies without exceptions.

#### Scenario: a new pi finding is medium

- GIVEN a `pi` answer with a new `corporate-sensitive` finding
- WHEN normalization
- THEN the finding has `confidence:"medium"` and `severity:"medium"`.

### Requirement: Fusion/dedupe

Findings of one file and kind with overlapping `span` ranges MUST be merged. The merged finding
MUST keep the full `detectors` list, the union of known `engines`, the greatest `severity` and the
combined line range. `ruleId` MUST be kept only when the merged findings have a single distinguishable
value; with several different `ruleId`s the field MUST be absent — a conflict MUST NOT be resolved
by picking one value. Unknown sources are not replaced with known ones.

#### Scenario: different kinds do not merge

- GIVEN span X = person-name, span X = confidentiality-marker
- WHEN fusion
- THEN two findings stay.

#### Scenario: merging known engines

- GIVEN the same finding was confirmed by the OSS engines Gitleaks and full-name
- WHEN fusion
- THEN `engines` contains both safe identifiers in a stable order.

#### Scenario: conflicting rule identifiers

- GIVEN the findings being merged carry different valid `ruleId`s
- WHEN fusion
- THEN the merged finding contains no `ruleId`; no identifier
  is picked arbitrarily.

### Requirement: Merging piReviews while keeping reviews

The `piReviews` of merged findings MUST be merged into one list while keeping all source IDs — a
review MUST NOT be lost during a merge. If the merged findings hold several reviews with one source
ID and different decisions, the most cautious one stays (`confirm` outweighs `uncertain`,
`uncertain` outweighs `dispute`); on a tie — a full deterministic order by review fields. The result
MUST NOT depend on input order. Findings of different kinds on one range MUST NOT be merged.

#### Scenario: reviews survive the merge

- GIVEN two findings being merged, each with `piReviews` carrying its own source IDs
- WHEN fusion
- THEN the merged finding contains reviews for every source ID of both
  findings.

#### Scenario: conflicting decisions for one source ID

- GIVEN two findings being merged each carry a review with the same `sourceId`: one
  `confirm`, the other `dispute`
- WHEN fusion in any input order
- THEN the merged finding contains one review for that ID with decision
  `confirm`; the result is the same in both orders.

### Requirement: Excerpt masking

By default `excerpt` MUST mask the value: the first `k` characters, `…`, the last `k` characters
and ` [N]`, where `k` is the mask width (default 2) and `N` is the length in characters (code
points). A value of up to 8 characters MUST be masked entirely to `…` at any width.
`--reveal` keeps the original value and is recorded in `summary.json` as `"reveal": true`.
A test MUST prove the planted secret is absent from the report directory in the default mode.

#### Scenario: masking by default

- GIVEN a finding with the value `super-secret-token-value`
- WHEN writing the report without --reveal
- THEN excerpt = `su…ue [24]` (first and last 2 characters, `…`, length),
  the value occurs nowhere in the report-dir. Values of at most 8 characters
  are masked entirely to `…`, because two edge characters would reveal them
  almost completely.

### Requirement: Excerpt mask width

The number of visible characters per edge (the mask width) MUST be the integer 0, 1 or 2, default 2. At width 0 the result MUST be `… [N]`: no character of the value is visible. Width 2 MUST give
the previous result byte for byte.

#### Scenario: width 1

- GIVEN the value `super-secret-token-value` and mask width 1
- WHEN writing the report without --reveal
- THEN excerpt = `s…e [24]`; the 8-character value `abcdefgh` gives `…`.

#### Scenario: width 0

- GIVEN the value `super-secret-token-value` and mask width 0
- WHEN writing the report without --reveal
- THEN excerpt = `… [24]`: not a single character of the value; the 8-character
  value `abcdefgh` gives `…`.

#### Scenario: the threshold boundary

- GIVEN the values `abcdefgh` (8 characters) and `abcdefghi` (9 characters)
- WHEN masking at width 2, 1 and 0
- THEN 8 characters give `…` at any width; 9 characters give `ab…hi [9]`,
  `a…i [9]` and `… [9]`; an emoji at the edge counts as one character.

### Requirement: File verdict

`flagged | clean | error | skipped(reason)`; verdict `clean` with a stream off or crashed MUST
NOT be presented as "proven cleanliness" — `summary.json` MUST contain per-stream coverage (how
many files each detector actually checked). The `pi-not-selected` verdict reason and the `pi`
state `not-selected` stay in the format: the current version does not write them, and readers MUST
accept them from stored data.

#### Scenario: a crashed stream is visible in coverage

- GIVEN the pi stream crashed on half of the files
- WHEN the summary is built
- THEN coverage.pi.checked < total; such files are not counted as clean.

#### Scenario: a stored selection decision is readable

- GIVEN stored data where a file has the `pi` state `not-selected` with
  reason `pi-not-selected`
- WHEN it is read
- THEN the read finishes without error, and the state and reason match what was
  written.

### Requirement: pi-not-selected reason for excluded files

A file excluded at the read stage (`size`, `binary`, `encoding`, `missing`, `symlink`,
`submodule`, `untracked` or a read error) MUST NOT get the `pi-not-selected` reason: its verdict
is determined by the read stage and the other streams (for example, `skipped` with reason `binary`
or `flagged` with an `oss` finding), and its `pi` state is a technical skip with reason
`file-excluded` (spec scan-orchestration-pi). Consumers — `findings.json`, the viewer and the
dashboard.

#### Scenario: an excluded file keeps the read-stage reason

- GIVEN a binary file where `oss` found no findings
- WHEN the verdict is built
- THEN the file has verdict `skipped` with reason `binary`, the `pi` state is
  `technical-skip` with reason `file-excluded`, and the `pi-not-selected` reason
  is absent.

### Requirement: Read errors in stream coverage

A consumer of `summary.json` from CLI `scan` MUST see a file that could not be
read (missing permission, I/O error) in `coverage.<stream>.errors` of every
enabled stream, not in `skipped`. Rule-based skips (`size`,
`binary`, `encoding`, `missing`, `symlink`, `submodule`, `untracked`) and the
`pi` path counters (`piCoverage`) do not change.

#### Scenario: an unreadable file

- GIVEN one tracked file cannot be read because of permissions, and a second is skipped
  as a symbolic link
- WHEN `summary.json` is built
- THEN the stream has `errors` equal to 1 and `skipped` equal to 1.

### Requirement: Coverage of an unread file

A file whose content the scanner did not read (`size`, `binary`, `encoding`) MUST count, for the
report's user, in every stream's coverage as `skipped`, even if a repository-wide detector
(Gitleaks) looked at it. Such a detector's findings MUST stay in the report. A detector error on
such a file MUST stay an error.

#### Scenario: a binary file

- **GIVEN** a repository of a text file and a binary file, the `oss` stream
- **WHEN** the run finished without findings
- **THEN** the `oss` coverage: `checked: 1, skipped: 1, errors: 0`.

#### Scenario: a secret in an unread file

- **GIVEN** a file larger than the size limit, containing a secret
- **WHEN** the run finished
- **THEN** the finding is in the report, and the file is listed as `skipped` in the `oss` coverage.

### Requirement: Finding merge time

Finding merge time MUST grow roughly linearly with their number, including when all findings are
of one kind in one file.

#### Scenario: a very long single-group list

- **GIVEN** 150,000 findings of one kind in one file with overlapping ranges
- **WHEN** they are merged
- **THEN** the result is one finding with the combined range in seconds, not tens of seconds.
