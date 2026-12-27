# dashboard-history-accessibility Specification

## Purpose

This spec covers the dashboard's accessibility and interface texts: focus, modals,
labels, hints, and the theme. Split out of `dashboard-history`; the shared rules for
this area live there.

## Requirements

### Requirement: Honest deadline and empty-filter hints

The deadline preview in the new-scan form MUST update as time passes while
the deadline is set, and match the time that will be sent in the request.
The next deadline MUST be the same local `HH:MM` on the next calendar
day, not 24 hours later, including clock-change days; a nonexistent local time MUST resolve
forward, an ambiguous one to the earlier occurrence, and the preview MUST show the actual
time. An empty result of the repository filter MUST look different from an empty history.

#### Scenario: The preview rolls to tomorrow

- GIVEN the form is open at 06:58 with a deadline of 07:00
- WHEN the clock passes 07:00
- THEN the preview shows "tomorrow 07:00".

#### Scenario: The switch to daylight saving

- GIVEN timezone `America/New_York` and a request for 07:00 on the day before March 8
- WHEN the next deadline is computed
- THEN the result's local time is 07:00.

#### Scenario: A filter with no matches

- GIVEN history has scans and the filter `no-such-repo` is set
- WHEN the list is empty
- THEN it shows "No scans for this repo." with a reset button, not "No scans yet".

### Requirement: Safe actions and dashboard accessibility

The catalog MUST show native help for / and g with the letters n, f, k, d, s, i and a checkbox
to turn off character commands. If localStorage is available, the setting MUST persist in the
browser. A localStorage read or write error MUST NOT break the catalog or the theme choice; a
setting change MUST take effect in the current window. Turning the commands off MUST clear a
half-typed prefix, and Escape MUST stay available.

#### Scenario: Storage unavailable

- GIVEN reading or writing localStorage throws
- WHEN the user opens the catalog or changes a setting
- THEN the interface stays usable.

### Requirement: Keyboard commands and composed input

Commands MUST NOT fire with ctrl/meta/alt held, composed input, editable focus, or inside a
dialog. Both grouping letters MUST be case-insensitive.
Grouping MUST wrap without inner horizontal scrolling at
375 px width. There is one Stop button, in the feed; confirmation is inline (Stop
/ Keep running) before any request; cancelling MUST NOT send the request. A modal MUST make the
background inert and restore its prior state before returning focus, without blocking its own container.

#### Scenario: Cancelling a stop

- GIVEN an active scan
- WHEN the user picks Keep running
- THEN no request is sent.

#### Scenario: Closing the modal

- GIVEN a background with its original inert values
- WHEN the modal closes
- THEN the values are restored before focus returns to the opening element.

### Requirement: One h1 on the scan page

The scan page MUST contain exactly one h1 while loading, on error, when the scan is missing, and
after a successful fetch.

#### Scenario: The scan page has one h1 in every state

- WHEN the scan page is loading, has data, has an error, or finds no scan
- THEN the page has exactly one h1.

### Requirement: Focus stays inside the modal border

The dashboard's modal MUST keep Tab and Shift+Tab moves inside
the dialog, including when a background click moved focus to the
container itself with `tabindex=-1`. In that state Tab MUST move
focus to the first available element, Shift+Tab to the last. When no such
elements exist, the move MUST be prevented. The existing Escape behavior, background
inertness, and focus return MUST stay.

#### Scenario: Tabbing from the container after a background click

- GIVEN an open add-stream dialog, an inert background, and focus on the container itself after a background click
- WHEN the user presses Shift+Tab or Tab
- THEN focus moves to the dialog's last or first available element respectively and does not leave it.

### Requirement: The full modal title wraps

The shared modal container of the dashboard MUST allow native wrapping of
unbroken words in the nested title at a window width of 375 px.
The full title text MUST stay readable inside the card
in both themes without clipping or an ellipsis. The dialog's accessible name,
Tab and Shift+Tab moves, background inertness, closing, and focus return MUST
stay.

#### Scenario: A long repository name in the dialog

- GIVEN a scan with an unbroken 180-character repository name and a 375 px window
- WHEN the user opens the add-stream dialog in either theme
- THEN the full title wraps inside the card, the controls are reachable, and the focus and close behavior is kept.

### Requirement: The flagged-file ratio reads grammatically

The flagged-file ratio in history and in the scan header MUST use "file"
at a total of 1 file and "files" at 0 or more than 1.

#### Scenario: One file in the scan

- GIVEN a scan with one file
- WHEN the flagged-file ratio is shown
- THEN the label reads "1/1 file flagged" or "0/1 file flagged".

### Requirement: The New scan header link stays on one line

The "New scan" link in the dashboard header MUST stay on one line and MUST NOT shrink at a window width of 375 px.

#### Scenario: A narrow window

- GIVEN a 375 px window
- WHEN the dashboard header is shown
- THEN the "New scan" label takes one line, and the header, when short on room, wraps to a second row and stays no wider than the window.

### Requirement: Quantitative dashboard labels read grammatically

The dashboard progress MUST use "file" at a total of 1 file and "files"
at 0 or more than 1. The form MUST depend on the total, not on the
number of processed files. The warning about excluded stale findings MUST
use "stale finding" at 1 and "stale findings" at a larger count; at zero
the warning MUST stay hidden. Numbers, percents, the scan state, and the
progressbar values MUST stay.

#### Scenario: Progress with a single file

- GIVEN progress 0/0, 0/1, 1/1, or 1/2
- WHEN the progress meter is shown
- THEN the labels contain "0 files", "1 file", "1 file", "2 files" respectively, and the percents and progressbar values do not change.

#### Scenario: Excluded stale findings

- GIVEN 0, 1, or 2 excluded stale findings
- WHEN the scan header is shown
- THEN at zero there is no message, at one it shows "1 stale finding excluded", at two "2 stale findings excluded".

### Requirement: A launch form without a repeated Pi label

The Pi field group in the new-scan form MUST have the accessible name "Pi review" and MUST NOT
show a second such heading next to the "Pi review mode" label. Stream labels MUST take at least 24 px
of height.

#### Scenario: The New scan form

- GIVEN the new-scan form is open
- WHEN the Pi block is shown
- THEN the group heading is available to assistive technology but visually hidden, and only the "Pi review mode" label is visible.

### Requirement: The Add stream dialog stands apart

The Add stream card MUST separate from the page with a control-colored border and a shadow, so it
stays distinguishable in the light theme.

#### Scenario: The light theme

- GIVEN the Add stream dialog is open
- WHEN it shows on the page
- THEN the card has a control border and a shadow.

### Requirement: Navigation, theme, and dates

The header MUST contain `<nav aria-label="Main">` with links Projects ·
History · New scan and `aria-current` on the active section; a shared handler
MUST skip meta/ctrl/shift/alt and non-left buttons (Cmd+click opens
a tab). The theme MUST switch with one cycling button
`aria-label="Theme: system"`. Dates MUST be formatted with
`Intl.DateTimeFormat("en-GB")`. History rows and the scan header MUST
show the path with a copy button that stays quiet when the clipboard is missing.

#### Scenario: Cmd+click is not hijacked

- GIVEN the scan history
- WHEN Cmd+click lands on "New scan"
- THEN the app does no navigation of its own (no pushState).

### Requirement: System theme by default, choice persisted

The dashboard MUST use the system theme (`prefers-color-scheme`) by default.
A manual theme choice (`light` or `dark`) MUST be saved to `localStorage` when the
storage is available and restored on the next open.

#### Scenario: The system theme and a saved manual choice

- GIVEN a clean `localStorage` and a live dashboard
- WHEN the user opens the page and then switches the theme to `dark`
- THEN before the switch the system theme (`prefers-color-scheme`) applies, and after it the choice is saved in `localStorage` and restored on reopen.

### Requirement: A busy slot refuses clearly

A `scan-already-running` refusal for a resume or a stream follow-up MUST
show the text "Another scan is running. Wait for it to finish
or open it" with a link to the active scan from `GET /api/queue`; such
requests MUST NOT enter the queue.

#### Scenario: Resume on a busy slot

- GIVEN the slot is busy and a resume was requested
- WHEN the server answers `409 scan-already-running`
- THEN the form shows the clear text with a link to the active scan.

### Requirement: Collapsible dialog sections work by keyboard

The dialog MUST include the first native summary in the Tab order. The content of a closed
details MUST NOT take focus, except its own first summary. After opening, its controls MUST become
reachable in both Tab directions. The initial focus MUST follow the same visibility rules.

#### Scenario: A closed section

- GIVEN a dialog contains a closed details with a summary and a button inside
- WHEN the operator walks Tab and Shift+Tab between neighboring actions
- THEN the summary takes focus
- AND the hidden button takes no part in the walk.

#### Scenario: An open section

- GIVEN the operator opens a details in the dialog
- WHEN the operator continues the Tab walk
- THEN the inner actions are reachable in document order.

### Requirement: A cache-permission warning in the UI

The UI MUST emit, on a skipped chmod, a safe warning to stderr and as boolean cachePermissionsWarning
in the scan details. The dashboard MUST show a polite status after the heading only when true.
Paths, the raw message, and values MUST NOT be stored. The validated marker MUST survive
finish/resume and restart; the diagnostic write MUST stay non-fatal and fenced.

#### Scenario: chmod refused

- GIVEN a UI scan uses the findings cache
- WHEN chmod returns EPERM or EACCES
- THEN the flush continues, a fixed notice appears in stderr and the UI; after opening history the marker is kept and no raw path appears.

#### Scenario: A normal cache or old history

- GIVEN chmod succeeds or the scan details carry no true marker
- WHEN the dashboard shows the scan
- THEN there is no notice; EIO stays the old error, not a warning.

#### Scenario: Repeated flushes and a failed diagnostics write

- GIVEN the findings cache uses a directory whose chmod was skipped
- WHEN flushes repeat or the marker write fails
- THEN one UI run emits one notice: `Cache directory permissions could not be restricted to 0700. Check the cache directory permissions.`; a missing marker write does not break the flush, and a stale owner does not write.

#### Scenario: Resume and summary replacement

- GIVEN history holds a true marker and earlier counters
- WHEN the scan resumes or finishes
- THEN only the separately checked boolean survives; stale terminal fields are cleared on resume, and arbitrary text in place of the marker is not carried over.

### Requirement: Readable headings and scan counts

Dashboard and report headings MUST scale with the root font and remain at least as large as adjacent body text.
Dashboard tool and severity labels MUST scale with the file name. Visible and spoken counts MUST use singular nouns for one item.

#### Scenario: A single file on a phone

- WHEN one tool completes a scan of one file at a viewport width of 360 CSS pixels
- THEN the headline includes "1 tool checked 1 file" and the main navigation and theme control share one row at the default font size with no active scan.

#### Scenario: Enlarged text

- WHEN the root font size increases from 16 to 32 CSS pixels
- THEN the file tree labels and section headings grow with the text and remain readable.
