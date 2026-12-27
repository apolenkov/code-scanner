# catalog-report-viewer Specification

## Purpose

This spec describes the report viewer and how it is served: the serve command, token mode, the catalog with filters, accessibility and responsiveness, and state keeping. It was split out of `catalog-report`; the shared requirements for the area live there.

## Requirements

### Requirement: The viewer is a catalog with filters

The viewer MUST show a files table with the check outcome and the finding count, plus a findings
table. The following MUST be available: filters by check outcome, finding kind, detector, severity
level (`severity`) and folder; grouping by finding kind, detector, severity level and folder; a
detailed file view. The outcomes `error` and `skipped` MUST differ from `clean`: they mean the
file check did not fully complete.

#### Scenario: an incomplete check is not counted as clean

- GIVEN one file got `error` or `skipped` from at least one stream
- WHEN the viewer shows the catalog
- THEN the file is not shown as `clean`; the reason is visible in its outcome status,
  and stream coverage is available in the summary.

#### Scenario: explaining a merged finding

- GIVEN one finding was confirmed by Gitleaks, full-name detection and pi
- WHEN the user expands it in the catalog from the keyboard
- THEN all three sources are visible, the masked excerpt and the place checked in the
  original file without revealing the full value.

### Requirement: Telling clean, skipped and empty files apart

`clean` means all enabled streams checked the file and found no findings. Empty files MUST be
distinguishable. The `pi-not-selected` state MUST be shown separately as a completed selection
decision, not as "checked" and not as an error. A finding MUST show a human-readable signal-kind
name, including `personal-data` and `corporate-sensitive`, note the excerpt masking and list the
checking streams and the known concrete engines.

#### Scenario: a clean file and a file outside Pi selection look different

- GIVEN a report with a file without findings and a file with reason `pi-not-selected`
- WHEN the user views the file list and opens the file
- THEN the first shows verdict `clean`, the second shows the reason as the text
  "Not selected for Pi review".

#### Scenario: File errors in a portable report

- GIVEN a file with a known error code
- WHEN the user opens the file in the report or dashboard
- THEN both views MUST name the tool from the code and give the same explanation.
  Generic file and detector errors MUST use a complete sentence without blaming a specific tool.
  A FIO worker failure MUST be distinguished from a task deadline.

#### Scenario: A Git path contains a byte outside UTF-8

- GIVEN a tracked file with byte E9 between `src/caf` and `.ts`
- WHEN the report or dashboard lists the file
- THEN it MUST show `src/caf\xE9.ts` under `src` and keep the original unique key for selection.

#### Scenario: A displayed directory name collides with a valid literal name

- GIVEN an undecodable directory and a valid file or directory whose literal name equals its
  escaped display label
- WHEN the report or dashboard builds the tree, counts planned files, reveals or scopes a folder
- THEN every prefix MUST use its canonical raw path key, with the readable label used only for
  presentation. The file and folder MUST stay separately selectable. Scoping the selected folder
  MUST NOT change the ordinary typed substring search.

### Requirement: Keyboard access to finding details

Details MUST open from the keyboard and show the path, line, severity level, confidence
and the safe rule identifier if present, plus the `piReviews` entries (decision, source ID
and source, reason code, model version) without free model text. The unknown source of an old
finding MUST stay unknown, without a heuristic substitution. Sorting by severity, path and
source MUST have a stable order for equal values.

#### Scenario: the "has secret" filter

- GIVEN findings.json with 10 files, 3 flagged
- WHEN the "has secret" filter
- THEN exactly 3 flagged files are visible.

#### Scenario: pi reviews are visible on a finding

- GIVEN a first-stage finding with a confirmed `confirm` review and a
  disputed `dispute` review from `pi`
- WHEN the user expands the finding
- THEN both `piReviews` entries are visible with source IDs, decisions and reason
  codes; no free model text is present.

### Requirement: Viewer responsiveness and WCAG contrast

The viewer MUST keep tables and details usable on a narrow screen and keep WCAG AA contrast.

#### Scenario: narrow screen and contrast in both themes

- GIVEN the report has a file with a long path, the Files tab is open on a screen narrower than 640 px
- WHEN the user selects that file's row in the light or dark theme
- THEN the file rows reflow, the long path wraps and the close button of the
  details is visible, and text-to-background contrast is at least 4.5:1.

### Requirement: The serve command

`code-scanner serve <report-dir>` MUST serve the report directory over HTTP
only on the local machine (`loopback`), using `node:http` without
third-party dependencies. The server MUST reject
foreign Host/Origin and MUST forbid access through symbolic links
outside the report directory.

#### Scenario: serve returns index.html

- GIVEN a ready report-dir
- WHEN `code-scanner serve` is running and GET /
- THEN 200 text/html with the viewer markup.

#### Scenario: serve does not expose files outside the report

- GIVEN a ready report-dir with a symbolic link to an external file
- WHEN a client requests that link
- THEN the server returns 403 without the external file's content.

#### Scenario: serve rejects a foreign origin

- GIVEN the server runs on loopback
- WHEN a client sends a Host or Origin of another origin
- THEN the server returns 403 without report content.

### Requirement: Token mode of serve

`code-scanner serve` MUST by default require a token just like `ui`:
random per launch or `CODESCAN_UI_TOKEN`; signing in via `GET /?token=<T>`
issues a session cookie; without a token and cookie the server MUST answer 403.
The `--no-auth` flag MUST disable the check. A generated token is printed
in the URL; a token from the environment is not printed.

#### Scenario: a request without a token is rejected

- GIVEN `serve` runs with a token
- WHEN GET /findings.json without token and cookie
- THEN 403 without report content.

#### Scenario: token sign-in opens the report

- GIVEN `serve` runs with a token
- WHEN GET /?token=<T>, then GET /findings.json with the issued cookie
- THEN the first answer is 303 with a cookie, the second 200.

### Requirement: Viewer accessibility and responsiveness

The viewer MUST contain exactly one native `main` with no overridden role, inside which
live the tab list and the tab panel (`role=tabpanel`). The tabs MUST have a single Tab stop;
the left and right arrows, Home and End MUST move focus between tabs, and selection MUST happen
on Enter or Space. A long file path in the drawer MUST wrap and MUST NOT push the close
button out of the window.

#### Scenario: tab navigation with arrows

- GIVEN focus is on the selected "Findings" tab
- WHEN the right arrow is pressed
- THEN focus moves to "Files", selection unchanged until Enter or Space.

#### Scenario: a long path on a narrow screen

- GIVEN a 375 px window and a file drawer with a very long path
- WHEN the drawer is open
- THEN the document width is not greater than the window, the close button is fully visible.

### Requirement: The filter panel on a wide screen

The filter panel MUST become usable after the window widens to 640 px and beyond, without a
reload. Nested OSS tool checkboxes in the dashboard MUST have a hit area at least 24 px tall.

#### Scenario: widening the window

- GIVEN the filters are collapsed in a window narrower than 640 px
- WHEN the window widens to 640 px or more
- THEN the filter panel is expanded and usable.

### Requirement: Responsive file table of the viewer

The viewer's Files tab MUST keep a readable full file path, check result, finding
count and Pi status in a 375 px window in both themes, without horizontal document overflow.
Below 640 px the path MUST take its own full-width row, and the Pi status and finding count MUST
have labels next to the value. The path MUST stay an accessible button with the full name and
a hit area at least 24 px tall.

#### Scenario: Pi status does not squeeze the path on a narrow screen

- GIVEN a 375 px window, both themes, and a table with a long path, a Pi technical skip and files without a recorded Pi status
- WHEN the Files tab is open
- THEN the document width is not greater than the window, the full path reads on its own row, and the Pi Status and Findings values have labels and are not hidden.

### Requirement: Table headers and an accessible file drawer

Table headers MUST stay accessible to assistive technology. On a wide screen
the ordinary table with the file's directory MUST stay. Opening the drawer and returning focus after it
closes MUST stay.

#### Scenario: wide table and opening the drawer

- GIVEN a 1440 px window and a files table with Pi status
- WHEN the user opens a file and closes the drawer with the button or Escape
- THEN the directory and all table values are visible, focus returns to the full file-path button.

### Requirement: Wrapping a long target in the header

The scan headers in the dashboard and the portable report in the viewer MUST
keep the full target path and repository name on a narrow 375 px screen,
allowing continuous words to wrap without horizontally widening the document.
The dashboard revision identifier shown MUST wrap the same way.
Useful values MUST NOT be cut with an ellipsis or hidden overflow.
Scan actions and report tab switching MUST stay available.

#### Scenario: a long target on a narrow screen

- GIVEN a scan with a long absolute path, a continuous repository name and a revision identifier
- WHEN the dashboard or the portable report is open in a 375 px window
- THEN the header wraps the full values within the available width, does not widen the document, and actions and tabs stay available.

### Requirement: Count of findings shown when grouping by file

The accessible status of the findings list MUST count each shown finding once, including a
finding with several paths under grouping by file, and MUST NOT show a number greater than the
total.

#### Scenario: a finding with two paths

- GIVEN a report with one finding that belongs to two files
- WHEN grouping by file is selected
- THEN the status shows "1 of 1 finding shown".

### Requirement: Visible count of findings shown in the report

The portable report's findings tab MUST show the number "N of M findings shown" as visible text
with role status (a finding with several paths counts once), not only for assistive technology.

#### Scenario: a report without filters

- GIVEN a report with one finding and no filters
- WHEN the findings tab is open
- THEN the text "1 of 1 finding shown" is visible on screen with role status.

### Requirement: Keeping viewer state across navigation

The viewer MUST keep the selected directory without truncation after a reload or sharing the URL. The
Files tab MUST keep its directory, verdict and Flagged Only filters in the URL hash independently
of the Findings tab filters. Clearing a Files filter removes its hash key. The
Skip to Results link MUST move focus to main and scroll to the results, keeping the tab and filters
in the URL.

#### Scenario: a long directory and jumping to results

- GIVEN a selected directory longer than 128 characters, or the Files tab is active with a saved filter
- WHEN the user reloads the URL or activates Skip to Results
- THEN the directory selection and the visible results are kept; the jump does not replace the state fragment.
