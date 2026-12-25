# recall-comparison Specification

## Purpose

This spec describes measuring the `oss` stream next to standalone secret scanners on the labeled `recall-v1` corpus.

## Requirements

### Requirement: Comparison with standalone scanners

The repository SHALL contain the command `pnpm --filter @codescan/e2e recall:compare`. It builds the corpus with the default seed and measures four runs over the same labels: `gitleaks dir` with default settings, `gitleaks dir --max-archive-depth 3`, `trufflehog filesystem --no-verification` and the `oss` stream.

#### Scenario: Repeatability

- **WHEN** the command is run twice on the same machine with the same tool versions
- **THEN** the finding and match counts in both runs are identical (run time is not part of the comparison)

#### Scenario: Missing tool

- **WHEN** `gitleaks` or `trufflehog` is not found in `PATH`
- **THEN** the command fails naming the missing tool, instead of printing a table without its column

### Requirement: Comparison output layout

The output SHALL contain tool versions, the corpus seed and three sections. The first: a table for the `credential-secret` kind (TP, FN, FP, recall, precision, false positives in clean files, hard-negative labels hit across all kinds, findings without a line). The second: the other kinds of the `oss` stream, with the share the corpus expects from that stream specifically. The third: `credential-secret` cases where a standalone run and the `oss` stream disagree.

#### Scenario: Three sections

- **WHEN** the test prints the output from finished metrics of four runs
- **THEN** the first table has four rows with identical columns, the second lists only kinds other than `credential-secret`, and the third section has one row per run except the `oss` stream

### Requirement: Identical run conditions

All runs SHALL read the same corpus working directory without a `.git` directory. Findings SHALL be matched to labels by the rule from the matching requirement: standalone scanners do not know kinds, so their findings count as `credential-secret` findings. Standalone scanners SHALL run without their own settings files and without checking tokens over the network.

#### Scenario: Report parsing

- **WHEN** the test parses synthetic `gitleaks` (JSON) and `trufflehog` (JSON-lines) reports
- **THEN** the path is normalized to a path relative to the corpus, a file inside an archive (`archive.zip!file`) counts as the archive, the line is taken from the report, a finding without a line is kept without a span, and log lines and unrelated sources are skipped

### Requirement: Measurement page

The page `docs/evidence/scanner-comparison.md` SHALL name the tool versions, the command, the seed, the measurement date and the limitations: synthetic data, one corpus, the `oss` stream is built on `gitleaks`. The page SHALL keep all measured numbers, including cases where the `oss` stream is no better than a standalone tool.

#### Scenario: Measurement page

- **WHEN** the test reads `docs/evidence/scanner-comparison.md`
- **THEN** it names both tool versions, the `recall-v1` seed, the `recall:compare` command and a limitations section

#### Scenario: Numbers on the page match the run

- **WHEN** the `recall:compare` command prints the `credential-secret` table
- **THEN** every row of the table without the time column appears in the page text, otherwise the command fails
