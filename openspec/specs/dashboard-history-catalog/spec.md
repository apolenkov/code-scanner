# dashboard-history-catalog Specification

## Purpose

This spec covers the run lists and the finding catalog in the dashboard: filters,
grouping, counters, and attribution. Split out of `dashboard-history`; the shared
rules for this area live there.

## Requirements

### Requirement: Catalog in the dashboard, state in the URL

When a scan opens, the dashboard MUST show a finding catalog grouped by at
least file (all findings and the file's final status), finding kind, stream,
severity, and folder. There must be filters by kind, stream, severity, and
status, plus search. The chosen scan, grouping, and filters MUST
persist in URL parameters: an opened link restores the same view.

#### Scenario: A link restores the chosen view

- GIVEN a scan is open with filter kind=person-name and grouping by
  files
- WHEN the URL is copied and reopened
- THEN the dashboard restores the same scan, filter, and grouping.

#### Scenario: Changing the grouping

- GIVEN a scan catalog grouped by files
- WHEN the user switches to "by threat type"
- THEN findings regroup by kind, group counters are correct, and the URL
  reflects the choice.

### Requirement: Shown-finding count and filter reset in the catalog

The dashboard's finding catalog MUST show an accessible status "N of M findings shown" (a finding
with several paths counts once) and, when the set filters (kind, detector, severity, verdict, q)
hide every finding, MUST offer a Clear Filters button in the empty state that resets those
address-state fields. When the client row cap cuts off loaded findings or files, the catalog MUST
report truncation even if the final fetched page reaches the server total.

#### Scenario: A final page crosses the catalog row cap

- GIVEN a final page reaches the server total but contains more rows than fit under the client cap
- WHEN the catalog loads the pages
- THEN only the capped rows are shown and the catalog reports truncation.

#### Scenario: A filter hid every finding

- GIVEN a scan with two findings and a search that matches neither
- WHEN the catalog is open
- THEN the status reads "0 of 2 findings shown" and Clear Filters clears the filters.

### Requirement: The shown-finding count is visible text

The dashboard catalog MUST show "N of M findings shown" as visible text with role status, not
only for assistive technology.

#### Scenario: Search hid part of the findings

- GIVEN a scan with two findings and a search that matches one
- WHEN the catalog is open
- THEN the screen shows the text "1 of 2 findings shown".

### Requirement: A visible mark on the active grouping

The active Group By button MUST differ from the others with an accent underline, not just a
background; inactive buttons MUST carry a transparent underline of the same thickness so the row
does not shift.

#### Scenario: File grouping is chosen

- GIVEN a catalog grouped by File
- WHEN the Group By row is shown
- THEN the File button has an accent underline and the others a transparent one.

### Requirement: The live catalog does not freeze on a late reply

The live catalog MUST re-read every 5 s with at most one request
in flight; an update that lands while a request is still open
(a terminal progress event) MUST queue one fresh
read: once the shared request finishes, a second request runs, and the
catalog shows the final data without a reload. Failure of one endpoint MUST NOT release the
in-flight slot before the other endpoint settles.

#### Scenario: One endpoint fails while the other is pending

- GIVEN the findings request fails while the file request remains open
- WHEN a reload is requested
- THEN it waits until the file request settles, and only then starts a new catalog read.

#### Scenario: A terminal event lands on a request in flight

- GIVEN a catalog request is running when a terminal event arrives
- WHEN that request finishes
- THEN a second catalog read runs and the data is final.

### Requirement: A failed history page does not re-request itself

A failed next page MUST clear `hasMore` and stop the
auto-fetching (Projects) and the sentinel (History): the same page MUST NOT be
re-requested without user action. The error MUST show
with an explicit "Retry loading scans" button that restarts the
list from the first page.

#### Scenario: Paused until an explicit retry

- GIVEN the next-page request failed
- WHEN the page settles into the error
- THEN no further requests happen until "Retry loading scans" is clicked.

### Requirement: Distinguishable scan history rows

History rows in `views/history-view` and in the scan list MUST show the start time next to
the name (HH:MM:SS, `Intl.DateTimeFormat("en-GB")` with hours, minutes, and seconds) and the short
commit (the first 7 characters of `head`, or no commit when absent, but always the time), so two
scans of one repository do not look identical.

#### Scenario: Two scans of one repository look different

- GIVEN two scans of one repository with different start times and commits
- WHEN the scan list is open
- THEN both rows show HH:MM:SS and the short commit next to the name,
  and the rows do not look the same.

### Requirement: Telling scans with the same target apart

When several scans in the shown list share one target (`targetDir`), each such
row MUST additionally show a sequential "#N" (N is the position among rows with the
same target in display order, starting at 1). Time, commit, and number MUST be
readable by assistive technology as part of the row.

#### Scenario: The same target gets numbers

- GIVEN two scans share a `targetDir` in one list
- WHEN the list is shown
- THEN the rows carry "#1" and "#2" respectively.

### Requirement: Per-file gitleaks and FIO without a migration

`ApiFileRow` MUST carry an optional `tools` (`{gitleaks?: state, fio?: state}`) derived from the
existing `streams.oss` plus the chosen tools, with no new DB column: tool states MUST match
`streams.oss` exactly (`checked`/`skipped`/`error` — both the same); no `oss` in
the row — no `tools`.

#### Scenario: gitleaks and FIO mirror the oss state

- GIVEN a file row holds the `oss` stream state
- WHEN the client fetches the scan's file list
- THEN in `tools` each chosen tool has the same state, and on an `oss` error both are
  in error; without `oss` there is no `tools` field.

### Requirement: Engine errors in the file row

One engine's error sinks the whole row (the detector drops the second tool's output), so a split
like "gitleaks error, fio checked" MUST NOT ever be drawn — `errorCode` carries the reason.
An unchosen tool MUST be absent (unselected). The client type, guard, and
`contract-sync.test.ts` MUST stay in sync. File chips and the inspector header MUST read their own
states, otherwise an honest "via oss"; the Tools panel MUST show per-file counters separately,
otherwise "via oss".

#### Scenario: One crashed engine takes both chips down

- GIVEN a file with `streams.oss=error`, `errorCode=oss-gitleaks-spawn`
- WHEN the dashboard draws the chips
- THEN gitleaks `!` and FIO `!`, no "via oss", and the reason reads
  from `errorCode`.

### Requirement: An honest outcome in the history list

`ApiScanSummary` MUST carry per-stream coverage
(checked/skipped/errors per stream, as in the scan details), computed
from the file rows. The list MUST use the same outcome function
(`model/run-outcome.ts`) as the details: a scan with a failed stream MUST
show "▲ Completed with errors" or "✕ Nothing was checked",
not a green "completed". Without `coverage` (an old server) the list MUST
show the raw status. The outcome logic MUST NOT be duplicated.

#### Scenario: A failed AGW reads honest in history

- GIVEN a scan `completed`, `agw` errors on 26 files, `oss` checked 26
- WHEN the history list opens
- THEN the badge is "▲ Completed with errors", not "✓ completed".

### Requirement: The finding table is collapsed by default

The findings table on the scan page MUST live in a `<details>` block headed
"All findings (table)", closed by default. The block MUST
open when the address first sets `kind`, `detector`, `severity`, `verdict`,
`q`, or `file`, or when `group` or `sort` differ from their defaults.
The table's content and controls MUST NOT change.

Only the user may close the block via its summary. Clearing the last
parameter MUST leave an open table visible and MUST NOT interrupt typing.

#### Scenario: A page with no filters

- GIVEN a scan page address with no filter parameters
- WHEN the page opens
- THEN the "All findings (table)" block is closed, the file tree and Problem spots are visible

#### Scenario: A link with a filter

- GIVEN the address carries `severity=high`
- WHEN the page opens
- THEN the "All findings (table)" block is open and shows the filtered table

#### Scenario: Clearing the search

- GIVEN the search field has focus and contains one character
- WHEN the user deletes that character
- THEN the table stays open and the search field keeps focus

#### Scenario: Manual close with a filter

- GIVEN the user closed the table with a filter active
- WHEN the file tree updates without changing the filter
- THEN the table stays closed

### Requirement: Finished OSS tools in the catalog

The file catalog SHALL extend the OSS tools chosen by the original request only with finished
stream runs. The canonical key `oss` SHALL include `fio` and `gitleaks`; the key `oss:<tool>`
SHALL include that tool alone. An unfinished run SHALL NOT credit a tool with the status of
a previously checked aggregate OSS stream.

#### Scenario: The added tool stopped

- **WHEN** the original scan chose `fio` and the added `oss:gitleaks` is still running, stopped, or ended in error
- **THEN** the catalog shows only `fio`

#### Scenario: The full set was added

- **WHEN** the original scan chose `fio` and the added run with key `oss` finished
- **THEN** the catalog shows `fio` and `gitleaks`

### Requirement: Independent attribution of OSS tool findings

A clean recheck of one OSS subset MUST NOT hide the neighboring tool's findings on the same SHA.
Scan-run findings with a NULL stream_key MUST be superseded only on a full oss recheck or when the
engine attribution unambiguously matches the subset being rechecked. Ambiguous mixed or unknown attributions
MUST survive until a full recheck.

#### Scenario: A follow-up run of the neighboring tool

- GIVEN the original gitleaks found a credential on a SHA
- WHEN fio checked the same SHA successfully with no findings
- THEN the gitleaks finding stays in the consolidated view and the file stays flagged.

#### Scenario: A recheck by the tool that owns it

- GIVEN a finding belongs to fio unambiguously
- WHEN fio rechecked the same SHA successfully with no findings
- THEN the old fio finding is superseded; other attributions survive.

### Requirement: A slow catalog's answer still lands when polled

The client MUST publish a finished catalog result even when the HTTP request runs longer than the
poll interval. A scheduled tick MUST NOT cancel delivery of the current result; an explicit refresh
after a finished job MUST keep one deferred repeat request.

#### Scenario: The request runs past five seconds

- **WHEN** the scheduled poll arrives before the files answer
- **THEN** the answer becomes available in the catalog and the next request does not overlap the current one

### Requirement: Current paths of a re-recorded finding

History MUST keep the current paths of a finding when the same id is recorded again on the same
SHA. Consolidated findings and the file list MUST show the finding's id on every current path of
the group, including after the database is reopened.

#### Scenario: A copy joins the group on resume

- GIVEN a finding is stored for a.ts and one stream of the group is still unfinished
- WHEN on resume b.ts joins the same SHA group and the finding is recorded again for both paths
- THEN after reopening the database the finding is attached to a.ts and b.ts, both files are flagged and carry its id.

### Requirement: Finding sort order

Sorting by severity, path, and source MUST be deterministic and survive navigation
through history. Old records with no engine MUST NOT be credited one: the dashboard shows only the
stream, a standalone report shows "Unknown (not recorded)". The
`findings.engines_json` field stores known engines; `NULL` means the engine is
unknown. The `findings.rule_ids_json` field stores the set of acceptable rule
ids; `NULL` means no rule attribution.

#### Scenario: The finding order repeats, and no engine is guessed

- GIVEN history holds findings, including old ones without `engines_json`
- WHEN the user picks sorting by path or source (`file`, `source`) instead of
  the default `severity` and walks through history
- THEN the order over the same data is the same, the choice is recorded in the address, and an old
  finding's table row shows only the stream, with no engine.

### Requirement: Consistent project and history outcomes

Project cards and history rows MUST use the same coverage and interruption evidence.
When a completed row may include a skipped stream, the dashboard MUST distinguish a
pending gate from file exclusions before showing a successful check.

#### Scenario: A stream is waiting for the operator

- GIVEN one stream checked all files and another awaits Finish skipped
- WHEN the operator opens Projects or History
- THEN the badge names the skipped stream without a green check.
