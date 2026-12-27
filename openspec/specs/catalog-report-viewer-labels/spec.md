# catalog-report-viewer-labels Specification

## Purpose

This spec describes the viewer's labels: contrast, skip reasons, quantitative labels, engine check marks and the Pi mode label. It was split out of `catalog-report`; the shared requirements for the area live there.

## Requirements

### Requirement: Labels, contrast and confirmed skip reasons

Visible control labels and table headers MUST use Title Case. An accessible
name MUST include the visible label; a redundant aria-label MUST be absent when the native label
already provides the full name. Opening the drawer by click MUST explicitly focus the file button
before selection, so closing by button or Escape returns focus regardless of Safari's behavior. The
actual text/background pairs in both themes MUST provide at least 4.5:1 contrast for normal text.

#### Scenario: closing after a click without automatic focus

- GIVEN focus is outside the file button
- WHEN the user clicks a file and then closes the drawer
- THEN focus returns to that file's button.

### Requirement: Unified skip-reason attribution for viewer and dashboard

The viewer and the dashboard MUST attribute the file's overall skip reason to each stream only for files
with verdict skipped and reason missing, symlink, submodule or untracked: such files never reach
the detectors. Files with reasons size, binary and encoding may be checked by detectors with
scansSkipped; these reasons, detector-skip and pi-not-selected MUST NOT be attributed to an
arbitrary stream from the file's overall verdict.

#### Scenario: the pre-check cut-off reason is visible on every stream

- GIVEN a file is skipped before detectors with reason missing, symlink, submodule or untracked
- WHEN OSS and Pi coverage are shown with one skip each
- THEN both streams list that file's reason.

#### Scenario: a file-level reason does not replace another file's skip reason

- GIVEN OSS checked a file with a file-level reason size, binary or encoding, and another file is skipped with reason detector-skip; OSS coverage is checked=1, skipped=1, errors=0
- WHEN OSS coverage is shown
- THEN the skip shows "Skip reasons not recorded", the checked file's overall reason is not attributed to OSS.

#### Scenario: a skip by some stream is not attributed to a stream

- GIVEN a file is skipped with reason detector-skip or pi-not-selected and the OSS stream has a skip
- WHEN OSS coverage is shown
- THEN the file's overall reason is not attributed to OSS, and the missing reason is marked explicitly.

#### Scenario: partially missing reasons

- GIVEN Pi has two skips and only one file has a safe piReason with piStatus technical-skip
- WHEN Pi coverage is shown
- THEN the known reason of one skip and "Skip reasons not recorded" are shown.

### Requirement: Showing piReason on a Pi technical skip

Confirmed safe piReason values MUST be shown only for Pi with piStatus technical-skip,
regardless of the file's overall verdict. When reasons are missing for all or some skips, "Skip
reasons not recorded" MUST be shown. If the number of known reasons exceeds the stream's skip
counter, only "Skip reasons not recorded" MUST be shown instead of a breakdown.

#### Scenario: a safe Pi reason while another stream did the check

- GIVEN a file with verdict clean or flagged has piStatus technical-skip and a safe piReason detector-skip; OSS checked the file without a skip
- WHEN OSS and Pi coverage are shown
- THEN the reason is shown only on Pi, and OSS with zero skips shows no reasons.

#### Scenario: an unsafe Pi reason

- GIVEN a file has piStatus technical-skip and a piReason outside the list of safe codes
- WHEN Pi coverage with one skip is shown
- THEN the original piReason text is absent, "Skip reasons not recorded" is shown.

#### Scenario: contradictory reason count

- GIVEN two files share the reason missing and OSS coverage contains one skip
- WHEN OSS coverage is shown
- THEN only "Skip reasons not recorded" is shown, with no reason breakdown.

### Requirement: Skip reasons at zero counters

With a skip count of zero, reasons MUST be absent. A full per-stream reason breakdown is not
supported. StreamCoverage stores counters, ApiFileRow.streams stores only statuses.

#### Scenario: no skips, no reasons

- GIVEN a stream in the report has `skipped` equal to 0
- WHEN the user views coverage by engine
- THEN the stream line shows "skipped 0" without reasons in parentheses.

### Requirement: Grammar of the viewer's quantitative labels

In the files summary the viewer MUST use "file" when the total file count is
1 and "files" when it is larger. When no files are flagged, "No files
flagged" MUST stay. The accessible status of the findings list MUST use
"finding" when the total finding count is 1 and "findings" when the count
is 0 or greater than 1. A filter MUST change only the number of findings
shown; the total, the grammatical form and the status role MUST stay.

#### Scenario: zero, one and two objects

- GIVEN a report with 0, 1 or 2 findings and the same number of flagged files
- WHEN the viewer is open
- THEN the summary and the accessible status show the correct numbers and the file/files and finding/findings forms.

#### Scenario: a filter hides the only finding

- GIVEN a report with one finding
- WHEN the search hides it and then the filters are cleared
- THEN the accessible status changes from "0 of 1 finding shown" to "1 of 1 finding shown".

### Requirement: Checked-engine mark in coverage

An engine's coverage line MUST show the green check mark "✓" only when the engine checked at
least one file. With zero checked there MUST be no mark, and the checked, skipped and errors
numbers MUST stay.

#### Scenario: Pi skipped everything

- GIVEN Pi coverage "0 checked, skipped 2" and OSS coverage "3 checked"
- WHEN the catalog summary is shown
- THEN the Pi line has no "✓" mark and the OSS line does.

### Requirement: Pi mode label in the coverage summary

The shared catalog summary of the viewer and the dashboard MUST mark the Pi mode with a visible
label and an accessible name "Pi mode: full". The label MUST describe the mode regardless of how
complete the check was. Data of old runs with mode `triage` MUST be read and shown with the same
label "Pi mode: triage". The existing counters eligible, selected, checked, not-selected, errors,
technical skips and calls MUST keep their actual values.

#### Scenario: full mode with an incomplete check

- GIVEN a full-mode report with 100 selected files, 22 checked and 78 technical skips
- WHEN the catalog summary is open
- THEN the visible label and accessible name equal "Pi mode: full", and Checked: 22 and Technical skips: 78 are shown.

#### Scenario: an old triage run is readable

- GIVEN a report or history of an old run with `piMode:"triage"`
- WHEN the catalog summary is open
- THEN the visible label and accessible name equal "Pi mode: triage", and the counter
  values do not change.

### Requirement: Hidden Pi line when Pi never ran

The line MUST stay hidden when Pi did not run and all of its counters are zero.

#### Scenario: no Pi line without a Pi run

- GIVEN a report where all `piCoverage` counters are zero
- WHEN the report is open
- THEN there is no Pi coverage line on the page.

### Requirement: Displaying custom stream identifiers

The viewer MUST render valid custom stream identifiers as strings even when they match inherited
JavaScript names. The label of an unknown stream MUST NOT take a value from the label table's
prototype.

#### Scenario: a custom stream with an inherited name

- GIVEN a finding belongs to a valid stream **proto**, constructor or toString
- WHEN the viewer opens the catalog and the details
- THEN the report renders and the label keeps the custom identifier.

### Requirement: Explaining an incomplete check in file details

The viewer's file details MUST show a safe reason for verdict skipped or error regardless of
whether piReason is present. Known reasons MUST have human-readable labels; an unknown code MUST
get a generic explanation without printing arbitrary report text.

#### Scenario: a skip or error without a Pi check

- GIVEN a file is skipped by size or encoding or ended with a read error, and piReason is absent
- WHEN the user opens the file details
- THEN a skip or error explanation is shown; no unknown free text is printed.

### Requirement: Truthful Pi pinning label

The viewer and the dashboard MUST call Pi pinned only when modelRevision and routeFingerprint are
valid immutable identities by the core's isPinnedIdentity criteria. unknown, latest, empty and
invalid identities MUST show the existing warning that results are not reused.

#### Scenario: a mutable Pi identity

- GIVEN the provenance contains latest in at least one identity
- WHEN the report summary is displayed
- THEN the banner says Pi is not pinned and results are not reused.

### Requirement: Coverage in the report banner

The banner MUST reserve the success mark for a nonempty report with only clean
file verdicts, no findings and no recorded errors or skips. It MUST keep the
flagged and finding counts visible alongside a coverage warning.

#### Scenario: No files checked

- GIVEN an empty report or only error verdicts
- WHEN the recipient opens the report
- THEN the banner says "No files checked" without a success mark.

#### Scenario: Skipped work across streams

- GIVEN no fully checked files and at least one skipped file
- WHEN the recipient opens the report
- THEN the banner says "No files fully checked" without a success mark.

#### Scenario: Mixed file outcomes

- GIVEN one clean file, one skipped file and one file with an error
- WHEN the recipient opens the report
- THEN the banner says "1 of 3 files fully checked" without a success mark.
