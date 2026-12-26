# recall-corpus Specification

## Purpose

This spec describes the labeled synthetic corpus for measuring recall and precision of the
`oss` and Pi streams: the generator with labels, the rule that matches findings to labels,
the offline `oss` check and the optional live Pi measurement.

## Requirements

### Requirement: Synthetic data

The recall corpus SHALL consist of synthetic data only. Hosts and mail addresses SHALL
belong to the reserved zones `*.example`, `*.invalid`, `*.test` (the public examples
`example.com` and `example.org` are allowed only in hard negatives). INN and SNILS checksums
SHALL be deliberately wrong, phones SHALL come from a fixed fictional prefix, the CRC of a
`ghp_` token SHALL be wrong, and person names SHALL be built from a pool of common first and
last names.

#### Scenario: C1

- **WHEN** the corpus test parses the planted values and all built files
- **THEN** every host belongs to a reserved zone, the INN and SNILS checksums are wrong,
  phones lie inside the fictional prefix, the `ghp_` CRC is wrong, and the name words come
  from the pool

### Requirement: Secrets

The bank and generator sources SHALL NOT contain literals that look like a secret: values
are assembled from descriptors (prefix, alphabet, length, a template without the body) while
the corpus is built, so that `gitleaks dir .` and `gitleaks git .` over the repository fire
neither on the code nor on the history.

#### Scenario: C2

- **WHEN** the test reads the source files of the `recall/` directory
- **THEN** none of the secret shapes is found in them (an AWS key, `ghp_`, `glpat-`,
  `xoxb-`, `github_pat_`, a JWT, a PEM body)

### Requirement: Labels

The generator SHALL write scannable files only into the corpus `repo/` directory; the labels
(`labels.jsonl`) and the manifest (`manifest.json`) SHALL lie next to `repo/` and SHALL NOT
get inside it. A label line SHALL carry `caseId`, `family`, `path`, `truth` (`pos` or
`hard-neg`), `kind`, `span` (inclusive `startLine` and `endLine`), `expectedBy`, `format`,
`encoding` and `placement`. Clean files SHALL be listed in the manifest without labels.

#### Scenario: C3

- **WHEN** the corpus is written to disk
- **THEN** `labels.jsonl` and `manifest.json` sit in the corpus root, there is no label or
  manifest file under `repo/`, and the file count under `repo/` equals the corpus file count

#### Scenario: C4

- **WHEN** the test takes the file lines by the label `span` (respecting the file encoding)
- **THEN** the planted value lies wholly inside those lines

### Requirement: Determinism

The corpus SHALL build deterministically by seed: the same seed SHALL give byte-identical
files, identical labels and identical planted values. Another seed SHALL change the planted
values. File contents SHALL be unique by SHA-256, except one deliberate pair of identical
files that tests deduplication groups (`paths[]`).

#### Scenario: C5

- **WHEN** the corpus is built twice with one seed
- **THEN** the SHA-256 of every file and all labels match

#### Scenario: C6

- **WHEN** the test groups corpus files by SHA-256
- **THEN** there is exactly one group of two files, and those two paths belong to labels
  with placement `dup`

### Requirement: Corpus v1 composition

The corpus SHALL cover six finding kinds (`credential-secret`, `internal-domain`,
`confidentiality-marker`, `person-name`, `personal-data`, `corporate-sensitive`), hard
negatives and 25 clean files. At least 20 files SHALL hold only `personal-data` or
`corporate-sensitive` kinds. The corpus SHALL show the format axes: BOM with CRLF,
cp1251, a line longer than 10 thousand characters, a 100–200 KiB file with a positive at its
tail, and a file above the read limit (1 MiB) expected only from `oss`.

#### Scenario: C7

- **WHEN** the test counts corpus labels and files
- **THEN** all six kinds, all format axes and placements are present, with at least 28 hard
  negatives and exactly 25 clean files

### Requirement: Axes

The corpus SHALL present the format axes: a binary file with a key (`blobs/archive.bin`,
expected from `oss` thanks to the rename in the private copy), a zip and a docx with a
synthetic key inside (expected from `oss`; the label lines are counted inside the archive
file), and a pair of identical files. A hard negative's `expectedBy` SHALL be empty; an
empty `expectedBy` on a positive label is allowed only with a written reason.

#### Scenario: Key in a binary file and in archives

- WHEN the corpus is built
- THEN labels in `.bin`, zip and docx carry `expectedBy: ["oss"]`, and hard negatives have it
  empty.

### Requirement: Matching

A finding SHALL count as a hit on a positive label when all conditions hold: the label path
is in the finding's `paths[]` (the finding expands to one observation per path), the kinds
match, and the inclusive line ranges `[startLine..endLine]` of the finding and the label
intersect in at least one line.

#### Scenario: C9

- **WHEN** the finding range `5..7` and the label range `7..9` intersect on line 7
- **THEN** the finding matches the label, while a finding `5..6` does not match that label

#### Scenario: C10

- **WHEN** a finding has `paths[]` of two paths, and each path has a label with the same kind
  and line
- **THEN** both labels count as found

### Requirement: Categories

In parallel, the category level SHALL be counted (`credentials`: `credential-secret`;
`personal`: `person-name`, `personal-data`; `corporate`: `corporate-sensitive`,
`internal-domain`, `confidentiality-marker`), where the category must match instead of the
kind; the `agw-entity` and `classifier-sensitive` kinds have no category. The matching SHALL
be one-to-one and greedy: positive labels are visited in the order (path, line), and each
takes the first free observation in the order (path, line).

#### Scenario: C11

- **WHEN** one finding intersects two positive labels
- **THEN** it goes to the label that comes first in the order (path, line), and the second
  label counts as missed

### Requirement: Streams

The stream SHALL be determined by the finding's `detectors[]`: the `oss` stream takes
findings with `oss`, the `pi` stream those with `pi`, the `merged` stream all findings. A
finding without a span (missing, or `startLine` below 1) SHALL be counted separately and
SHALL NOT enter either matching or false positives. An unmatched observation that intersects
an already matched positive label of the same kind SHALL count as a duplicate and SHALL NOT
enter FP or precision.

#### Scenario: C12

- **WHEN** a finding has no span or its `startLine` is 0
- **THEN** it is counted separately as a span-less finding and enters neither TP nor FP

### Requirement: False positives

An observation without a span, and a duplicate on an already matched positive label of the
same kind, are not false positives. Other unmatched observations SHALL count as false
positives; if an observation crosses a hard negative on path and lines (the kind is ignored:
the decoy text itself fooled the detector), it SHALL be attributed to that hard negative and
counted in the hard-negative hit rate.

#### Scenario: A decoy hit counts as a false positive

- GIVEN a finding of another kind on the lines of a hard negative
- WHEN metrics are computed
- THEN it is a false positive of that decoy.

### Requirement: Metrics

Metrics SHALL be computed per stream (`oss`, `pi`, `merged`) and kind (and also by
category): TP, FN, FP, recall and precision; a ratio with a zero denominator SHALL be
returned as `null`. Separately, the share of hard negatives the stream fired on, the number
of false positives in clean files, and the contract recall over `expectedBy` SHALL be
computed (the denominator is positive labels where the stream is listed in `expectedBy`; for
`merged`, labels with a non-empty `expectedBy`).

#### Scenario: C14

- **WHEN** metrics are computed on a hand-made set of labels and findings with a known
  answer
- **THEN** TP, FN, FP, recall, precision, contract recall, hard-negative hits and false
  positives in clean files match the expected values

### Requirement: Report

The `recall-report.json` report SHALL be deterministic: keys are sorted, the order of input
findings and labels does not affect the result, and it contains no excerpts from files. The
false-positive list SHALL look like `path:line:kind`. A markdown table SHALL be printed for
each stream.

#### Scenario: C15

- **WHEN** labels and findings are fed in reverse order
- **THEN** `recall-report.json` matches byte for byte, and keys are ordered

### Requirement: Offline

The test `packages/e2e/src/recall/recall-oss.test.ts` SHALL be part of the regular
`pnpm test` and, without network, run the real `oss` stream (gitleaks `dir` and `git`, the
person-name (FIO) pool, synthetic `CORPUS_DOMAINS`) in one process over a corpus written to a temporary
directory with `git init` and a commit inside `repo/`. Findings SHALL be matched to labels by
the rule above.

#### Scenario: C16

- **WHEN** gitleaks `dir` and `git` process the binary file `blobs/archive.dat` with an AWS
  key
- **THEN** the key is found, and the label expects `oss`

#### Scenario: C17

- **WHEN** gitleaks `dir` and `git` process the same file named `blobs/archive.bin`
- **THEN** the key is found thanks to the rename in the private copy, the label expects `oss`
  without a `knownGap` mark, and the baseline records it as found

#### Scenario: C18

- **WHEN** the `oss` stream processes `blobs/bundle.zip` and `blobs/report.docx` with a
  synthetic key inside
- **THEN** both labels are found, and the other baseline findings are unchanged

### Requirement: oss check

The check SHALL require: contract recall over labels with `oss` in `expectedBy` equals 1.0;
no positive found in `oss-baseline.json` is lost; the false-positive set of the form
`path:line:kind` is a subset of the baseline. The baseline SHALL store a found flag for each
positive label and a false-positive list without excerpts, and SHALL be updated only by
a run with `RECALL_UPDATE=1`, and the diff SHALL be printed.

#### Scenario: C19

- **WHEN** the check matches `oss` findings against corpus labels
- **THEN** all labels with `oss` in `expectedBy` are found, and the `contractMissed` list is
  empty

#### Scenario: C20

- **WHEN** `oss` reports a false positive absent from `oss-baseline.json`
- **THEN** the check fails naming `path:line:kind`, and the baseline does not change without
  `RECALL_UPDATE=1`

#### Scenario: C21

- **WHEN** a positive marked found in the baseline is no longer found
- **THEN** the check fails naming the `caseId`

#### Scenario: C22

- **WHEN** the check passes on the current corpus
- **THEN** the baseline records the `confidentiality-marker` hit on the corpus phrase
  `не является коммерческой тайной` ("it is not a trade secret"), and six `person-name`
  hits on place names, street names and company names

### Requirement: Gitleaks

The `gitleaks` binary in `PATH` is required: without it the run SHALL fail. A change of
`expectedBy` after calibration SHALL come with a written reason.

#### Scenario: gitleaks is not in PATH

- WHEN the recall suite for `oss` starts without `gitleaks`
- THEN the run fails.

### Requirement: Live Pi recall measurement

The test `packages/e2e/src/recall/recall-live.test.ts` SHALL skip until `LIVE=1` and
`LIVE_PI_PROVIDER_ID`, `LIVE_PI_API_KEY_ENV`, `LIVE_PI_BASE_URL`, `LIVE_PI_MODEL_ID` and the non-empty key
variable named in `LIVE_PI_API_KEY_ENV` are set, and SHALL NOT be part of the regular
`pnpm test` making a real Pi call.

#### Scenario: C24

- **WHEN** `LIVE` is not `1`, or the `LIVE_PI_*` variables or the key variable are unset
- **THEN** both tests of the suite are skipped, the CLI is not started and no network is used

### Requirement: Live measurement

When enabled, it SHALL write the corpus to a temporary directory with `git init` and a
commit, then call the BUILT CLI twice: `scan <repo> --streams pi` and
`scan <repo> --streams oss,pi`, both with `--no-fail` and `--out` into the temporary
directory; the child environment SHALL be limited to the allowlist of variables (foreign
environment configuration does not enter the measured run).

#### Scenario: Live measurement runs the built CLI twice

- GIVEN `LIVE=1` and the Pi provider settings are set
- WHEN the live recall measurement starts
- THEN the CLI runs with `--streams pi` and `--streams oss,pi`, both times with `--no-fail`.

### Requirement: Stream metrics

The CLI report SHALL be matched to labels by the rule above, and metrics per stream (`oss`,
`pi`, merged) and kind, together with the contract recall over `expectedBy`, SHALL be
printed to stdout. The test SHALL NOT check recall thresholds, because Pi is stochastic;
only a run that did not finish (`exitReason` not `completed`) or where Pi checked no file
SHALL count as a failure. The `recall:live` script of the `@codescan/e2e` package SHALL
build the project and run this test with `LIVE=1`.

#### Scenario: C26

- **WHEN** `LIVE=1`, the `LIVE_PI_*` variables and the key variable are set
- **THEN** `--streams pi` and `--streams oss,pi` run, and stdout prints the metrics tables
  and contract recall for each stream

#### Scenario: C27

- **WHEN** the CLI report has an `exitReason` other than `completed`, or `piCoverage.checked`
  equals 0
- **THEN** the test fails, because the measurement did not happen

### Requirement: Recording results

Run results SHALL be recorded manually in `docs/evidence/recall-pi.md` with the model version,
date and run count.

#### Scenario: C28

- **WHEN** Pi recall for some kind is below expectation
- **THEN** the test does not fail: the number is recorded in `docs/evidence/recall-pi.md`
