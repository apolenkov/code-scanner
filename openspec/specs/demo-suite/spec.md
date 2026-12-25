# demo-suite Specification

## Purpose

This spec describes the repository's demo commands: the fixture corpus, run
modes on real streams and the saved artifacts that prove the pipeline works end to end.

## Requirements

### Requirement: Demo commands

The repository MUST provide `pnpm demo` — a run of the three real streams (`agw`, `oss`, `pi`);
`pnpm demo:local` — an explicit run of the `oss` stream only.

#### Scenario: the full demo takes three streams, the local one only oss

- WHEN `pnpm demo` or `pnpm demo:local` runs
- THEN `pnpm demo` scans with `--streams agw,oss,pi`, and `pnpm demo:local` — with
  `--streams oss` and needs no external stream keys.

### Requirement: Dependency checks of the demo commands

Each command MUST run the preflight only for the dependencies its streams need (`git` always;
`gitleaks` for `oss`; `pi`, the `pi` configuration section from `DEMO_CONFIG_PATH`
and its key variable for `pi`; env keys for `agw`) before creating the run directory;
a missing required dependency MUST end the run with an error — degrading to a smaller
stream set is not allowed. There is no `pnpm demo:triage` command.

#### Scenario: a missing dependency aborts the demo

- GIVEN `pnpm demo` starts without the pi key variable (its name is `pi.apiKeyEnv` in `DEMO_CONFIG_PATH`) in the environment
- WHEN the preflight has run
- THEN the demo fails with the name of the missing dependency, and the directory
  `examples/.demo-work/<run-id>` is not created.

### Requirement: Fixture corpus and run artifacts

The demo MUST prepare a fixture Git repository of 26 tracked files and the "before" and "after"
commits of a change. The corpus composition MUST be fixed: 5 clean and borderline documents, 3
public materials and stubs, 4 personal-data files, 4 configurations and secrets, 3 corporate
documents and 7 Unicode and other files.

#### Scenario: two different commits are scanned — before and after the change

- WHEN the demo prepares the fixture repository and runs it
- THEN two commits are scanned, "before" and "after", with different Git SHAs; with equal SHAs the
  demo fails.

### Requirement: Composition of the demo fixture corpus

The corpus MUST include: a pair of files with identical content (proves one `pi` call per
SHA group); a long file with sensitive stretches spread apart, including the end of file
(proves long-file coverage); a test secret recognized by real Gitleaks but not a live key. All
corpus values MUST be fictitious. The "after" commit MUST keep
the same 26 paths, and model versions MUST NOT change between the "before" and "after"
states.

#### Scenario: the corpus composition is fixed

- GIVEN a prepared demo fixture repository
- WHEN its composition is checked
- THEN the 26 tracked files are split by categories 5+3+4+4+3+7, present are
  the identical pair, a long file with sensitive stretches at the end
  and a non-live secret recognized by Gitleaks; the second commit has the same 26 paths
  with unchanged versions.

### Requirement: Artifacts of a demo run

Each run MUST save artifacts to `examples/.demo-work/<run-id>/`: `repo`, `before`,
`after`, `history.db`, `comparison.json`; the `.demo-work` directory MUST be excluded from Git.

#### Scenario: run artifacts are saved

- GIVEN a finished `pnpm demo` run
- WHEN the working tree is checked
- THEN `examples/.demo-work/<run-id>/` contains `repo`, `before`, `after`,
  `history.db`, `comparison.json`, and the path is covered by `.gitignore`.

### Requirement: Verifiable demo result

`pnpm demo` MUST run two completed scans of one target with different Git SHAs (before and after)
and write `comparison.json` with a summary of coverage, sources, deduplication and token usage. All
26 eligible paths MUST be checked by `agw` and `oss` without errors and skips; `pi` coverage MUST
show a `selected` equal to the number of eligible paths, without errors and technical skips. The
artifacts MUST contain evidence of real Gitleaks, `pi` and service calls.

#### Scenario: two scans and a comparison summary

- GIVEN a finished `pnpm demo`
- WHEN `comparison.json` is read
- THEN two completed scans of one target with different Git
  SHAs are recorded, the coverage counters add up (selected = eligible), and the summary
  contains sources, deduplication and usage.

#### Scenario: a broken report fails the demo instead of being masked by zero

- GIVEN a run report missing a counter field or holding a string instead of a number
- WHEN the demo result is checked
- THEN the check fails naming the field instead of comparing zero.

### Requirement: Exit code or signal for a failed demo

A failed run MUST name either the exit code or the signal that ended the child process: an
invented code MUST NOT be substituted. A missing or non-numeric counter in the summary MUST fail
the check explicitly, not coerce to zero.

#### Scenario: a failed scan names the exit code or signal

- WHEN the child `code-scanner` in the demo ends with a non-zero code or by a signal
- THEN the demo error says "exited with code N" or "was terminated by <signal>", and a code is not
  substituted for a signal.

### Requirement: Whitelist of nested finding fields

The `comparison.json` summary MUST carry from `span` only integer positive `startLine` and
`endLine` with `endLine >= startLine`. In `piReviews` only correct `sourceId`,
`findingId`, `sourceDetector`, `verdict`, a safe `reason` code, a `span` projection and the allowed
`provenance` fields (`providerId`, `modelId`, `modelRevision`, `routeFingerprint`,
`detectorVersion`, `contractVersion`) MUST be kept.

#### Scenario: regression check

- GIVEN a finding with extra `excerpt` and `context` fields inside the range, a review and the provenance
- WHEN the comparison summary is built
- THEN the allowed metadata is kept and raw context is absent.

### Requirement: Dropping unknown summary fields

Unknown nested fields MUST NOT enter the summary; malformed ranges and reviews are
skipped.

#### Scenario: extra fields and bad ranges stay out of the summary

- GIVEN a finding in the report has unknown nested fields, a range ending before it starts,
  or a malformed review
- WHEN the demo builds the summary
- THEN it has no unknown fields, and such a range and review are skipped.

### Requirement: Hash of every checked path

Every path with Pi status `checked` MUST have a non-empty content-group hash in the `pathHashes`
table. A missing hash MUST end the check with the error `demo checked Pi file is missing its
content-group hash` before the call count is compared.

#### Scenario: regression check

- GIVEN a checked path without a hash and a call count reduced by one group
- WHEN the report is checked
- THEN the report is rejected with the missing-hash error.

### Requirement: Environment of the local demo

`pnpm demo:local` MUST run the scan without `NO_PROXY` from the developer's environment: the local
demo's internal domains come only from its own file and the seed values. `pnpm demo` MUST pass the
operator's `NO_PROXY` and `no_proxy` to the scan: the full demo runs in the operator's environment,
and its internal domains enter the check the same way as in a normal `scan` run.

#### Scenario: the local demo does not inherit NO_PROXY

- GIVEN the environment sets `NO_PROXY` with a list of internal hosts
- WHEN `pnpm demo:local` runs
- THEN the scan child process does not receive `NO_PROXY`, and the number of internal domains in its output equals the number from the demo file and the seed values.

#### Scenario: the full demo passes NO_PROXY

- GIVEN the full demo's variables, `NO_PROXY` and `no_proxy` are set
- WHEN `pnpm demo` runs
- THEN the scan child process receives both values unchanged.
