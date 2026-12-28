# dashboard-history-inspector Specification

## Purpose

This spec covers the scan details: Problem spots, the file tree, and the finding
inspector. Split out of `dashboard-history`; the shared rules for this area live
there.

## Requirements

### Requirement: The Problem spots and Tree sections in the scan details

The scan details MUST include a Problem spots section listing files with errors; with no
errors the section MUST NOT render. Files MUST group by the pair (stream, code): one group
instead of N rows — a heading like "AGW rejected the credentials — 26 of 26 files", the reason and
the fix in plain dictionary words, the code chip in a monospace font, and a `<details>` with the
file list.

#### Scenario: With no errors, no Problem spots section

- GIVEN a finished scan with no files in error
- WHEN the scan details open
- THEN there is no Problem spots section.

#### Scenario: One group instead of twenty-six rows

- GIVEN a finished scan where stream `agw` failed with `agw-auth` on all 26 files
- WHEN the scan details open
- THEN Problem spots holds exactly one group headed about 26 files
  with words about revoked access, and the files sit in a collapsible list.

### Requirement: errorCode and chips when two streams fail

A file carries one `errorCode`: with two failed streams the words read only on that stream's own
chip (`<stream>-…`; the `file-*`/`detector-*` families — on any chip), other chips show a generic
"couldn't check"; the Problem spots group and the "What it means" note are credited to a stream by
the code prefix. The directory tree MUST sit on the first screen under the scan feed:

```text
a flat `role=tree` with roving tabindex (↑↓←→, Home, End, `*`, Enter), a Collapse/Expand/problems toolbar, filters All/Problems/Errors/Skipped/ Failed tool (Failed tool carries a tool picker: Any tool, AGW, Pi, gitleaks, FIO; gitleaks and FIO read the oss state, and a sub-tool absent from `request.ossTools` is not counted by the filter), a collapsible legend (`▲◆○` finding, `✓` clean, `!` couldn't check, `⊘` skipped, `◐` scanning, chips AGW Pi GL FIO), a `?tq=` search with `<mark>` highlight, and an open-folders counter.
```

#### Scenario: A file with both an error and a finding counts in the finding counter

- GIVEN a file with verdict `error` whose path carries a finding in the catalog
- WHEN the directory tree is built
- THEN the finding counter of the file and of all its parent nodes includes that
  finding.

#### Scenario: The tree is on the first screen and works by keyboard

- GIVEN a scan with findings and errors
- WHEN the scan details open
- THEN under the feed sits a flat tree with `treeitem`s, exactly one
  `tabindex=0`, and an open-folders counter; arrows and Home/End move focus,
  Enter/Space on a file or a folder selects the node and opens the inspector
  on the right (a folder — its summary); the chevron and the ←/→ arrows control expansion.

#### Scenario: The Failed tool filter with its picker

- GIVEN a scan where `agw` failed and `pi` worked
- WHEN the tree filter Failed tool is set with tool AGW
- THEN only files with an `agw` error show; switching to Pi hides them.

### Requirement: Tool chips in the file row

Every file row MUST carry tool chips in the fixed order AGW · Pi · gitleaks ·
FIO (states: checked `✓`, error `!` with a hover reason, waiting `…`, skipped `⊘`, not
chosen — dimmed; gitleaks and FIO carry the oss stream state with an honest "via oss" tag, a
sub-tool absent from `request.ossTools` — `unselected`; below 480 px width the chip block wraps
under the file name and no chip is hidden).

#### Scenario: The four chips in a file row keep one order

- WHEN the user looks at a file row in the tree, including at a width under 480 px
- THEN all chips show in the order AGW, Pi, gitleaks, FIO; an unchosen tool is dimmed,
  and on a narrow screen the chip block wraps under the file name.

### Requirement: Picking a file in the tree and the inspector

Choosing a file MUST write `?file=` and open the inspector next to the tree (master–detail); on
screens under 1024 px the existing `ModalFrame` MUST open with a "← Files" button and focus return
to the row. The "show errors in the file tree" link in Problem spots MUST lead to the tree's
Errors filter.

#### Scenario: On a narrow screen the inspector opens as a dialog

- GIVEN a chosen file and a width under 1024 px
- WHEN the inspector renders
- THEN a `ModalFrame` with a "← Files" button is open; closing returns focus
  to the tree row.

### Requirement: Wide inspector finding focus

On a wide screen, "Open in inspector" MUST open the exact selected finding card and focus its
summary, even when that file is already selected. "Close inspector", or Escape not already
handled by a finding context window, MUST close the inspector and return focus to the connected
opening button. Tree selections and file-only deep links MUST NOT acquire a catalog opener.

#### Scenario: A second finding in the same file

- GIVEN a file with several findings and a wide screen
- WHEN the user activates "Open in inspector" for the second finding and closes the inspector
- THEN that finding's card opens and its summary receives focus; focus returns to the same opening button.

### Requirement: Inspector dismissal and focus

Closing a selected file, or Back while focus is in its inspector, MUST restore focus to its
opening catalog control or exact tree row. A refresh MUST NOT steal focus. Escape outside
the inspector MUST close a selected file, except while typing in a text field.

#### Scenario: Returning from a file inspector preserves navigation focus

- GIVEN a selected file opened from the tree, a direct link or a finding in the catalog
- WHEN Close or Escape dismisses the inspector, or browser Back removes the file selection
  while the inspector has focus
- THEN focus returns to the exact tree row or the catalog control that opened the finding;
  a later tree selection replaces the old catalog opener.
- AND a catalog refresh does not take focus from another control; Escape in a search
  input keeps the input focused and leaves the inspector selected.

### Requirement: Folder progress from the planned-scope

During a live scan a folder MUST show a `◐ 63%` segment and a mini bar from the `planned` scope; a
finished folder — a full mini bar; without a usable plan (absent, `truncated`, 404) it MUST stay
"N checked" with no errors in the UI. When `truncated`, the tree MUST show "tree limited to
20 000 files". The live catalog MUST re-read every 5 s with at most one request in flight;
`planned` MUST be read once per scan.

#### Scenario: The directory tree collapses

- GIVEN a scan with findings and errors
- WHEN the scan details open
- THEN the tree shows collapsible directory nodes with finding and
  error counters.

#### Scenario: A folder's percent from the planned-scope

- GIVEN a live scan and `GET /api/scans/:id/planned` with the file list
- WHEN a folder whose files partly carry verdicts renders
- THEN the folder has a `◐ N%` segment and a mini bar; on a 404 `planned` — only
  "N checked" with no errors in the UI.

### Requirement: The finding inspector never reveals the value

```text
The finding card is a native `<details>` (the first one open; with more than three findings the rest are closed), section order: the Why sentence → Found (the mask as-is + "N characters", N from `[N]`; 8 characters or fewer — "short value, fully hidden") → In context → Do → Technical details (Seen by · Rule · Pi · detector version · other paths).
```

```text
Header: severity badge (glyph and word), kind label, line (`L12`), a "{confidence} confidence" chip in words.
```

```text
What may be shown about the value is set by the "One UI over the central history" requirement; the file line is served only by the context endpoint on an explicit action (see "The line-context card on the client").
```

The "Copy path:line" button MUST copy `path:line` and confirm with "Copied" through the shared
live area.

#### Scenario: The card never reveals the value

- GIVEN a finding with the mask `Во…рь [12]` on line 12
- WHEN the file inspector is open
- THEN the mask, "12 characters", Why, and Do are visible; the raw secret
  is absent from the DOM and from the `/findings` answer for the synthetic secret.

#### Scenario: A short value stays fully hidden

- GIVEN a finding whose excerpt has no length (`…`)
- WHEN the file inspector is open
- THEN it shows "short value, fully hidden".

### Requirement: The file header and the folder summary

The file header MUST show the path, stream statuses, `errorCode`, `skipReason`, and
`piStatus/piReason`; the card list MUST be ordered by line number; a folder MUST show a summary
(`bySeverity`, top-5 files, "Expand problems here"). A finding-list row: kind with severity glyph →
dim folder + bold `file:line` → the mask as a chip → a stream tag; at 360 px — two lines.

#### Scenario: The folder summary shows severity and opens problems

- WHEN the user picks a folder in the tree
- THEN they see finding counts by severity, the worst files, and an
  "Expand problems here" button.

### Requirement: Finding actions follow the chosen file

For a deduplicated finding with several paths, the context request and "Copy path:line"
MUST use the path chosen in the inspector, not the finding's first path. The table grouped by file MUST open the
chosen group path, and the technical details list MUST omit the currently selected path.

#### Scenario: Context and copy for the second path

- GIVEN a finding with paths `src/a.ts` and `src/b.ts`, with `src/b.ts` chosen
- WHEN context is requested and the copy button is pressed
- THEN the request goes for `src/b.ts` and `src/b.ts:line` is copied.

### Requirement: Switching files resets the context

Switching the choice between paths of one finding MUST remove the shown context
from the DOM, restore the "Show in context" button, and require the high
confirmation again.

#### Scenario: Context does not outlive a file switch

- GIVEN context is shown for `src/a.ts` and `src/b.ts` is chosen
- THEN there is no context, the button reads "Show in context" again, and the
  confirmation for high is required again.

### Requirement: Tree folders are selectable for the inspector

A click on a folder row and Enter/Space on a folder MUST select the folder
(`onSelect`, the inspector shows the summary with "Expand problems here");
the chevron and the ←/→ arrows control expand/collapse. The scenario "the
tree is on the first screen and works by keyboard" reads with this clarification.

#### Scenario: Picking a folder opens its summary

- GIVEN a tree with a folder
- WHEN the folder is picked by click, Enter, or Space
- THEN the inspector shows the folder summary; the chevron toggles expansion
  without selecting.

### Requirement: The tree opens the ancestors of the chosen file

When opened through `?file=<path>` (and when a file is picked from the findings table) the tree
MUST once expand all ancestors of the chosen file without wiping the user's choice (the existing
set of open folders MUST stay; only missing ancestors are added). The chosen row MUST scroll into
the visible area (`scrollIntoView`, nearest) and MUST be marked as chosen: `aria-selected="true"`,
a visible outline or background (not color alone).

#### Scenario: A file in a closed folder becomes visible through a link

- GIVEN a scan with file `data/nested/report.ts` while folder `data` is closed
- WHEN a link with `?file=data/nested/report.ts` opens
- THEN the file's ancestors are expanded, the file row is visible in the viewport
  and carries `aria-selected="true"` with a visible outline or background.

### Requirement: Manual tree collapses stick

A re-render without a change of the chosen file MUST NOT overwrite the user's manual
collapses.

#### Scenario: A tree collapsed by hand stays collapsed

- GIVEN the user collapsed the file tree
- WHEN the page re-renders and the chosen file did not change
- THEN the tree stays collapsed.

### Requirement: Finding context: a manual hide and a lone value

Context auto-load MUST fire once per card opening (the closed → open
transition) and only for low and medium severity findings; high severity and
`credential-secret` — only by hand, with confirmation.

#### Scenario: Only non-high severity context loads itself

- GIVEN context is available (a dashboard without `--no-auth`)
- WHEN the user opens a finding card
- THEN a low or medium severity finding loads its context on its own once per
  opening, while a high one and a `credential-secret` do so only after confirmation.

### Requirement: The Hide context button and the Escape key

The "Hide context" button and the Escape key MUST move the context to `idle` without a reload: a
hidden window MUST NOT come back on its own — only via the "Show in context" button or after
closing and reopening the card (the reopen reads the session cache without a new
request). A card closed before another request finishes MUST NOT send its own queued request.

#### Scenario: Hide after an auto-load does not bring context back

- GIVEN an open low-severity card with loaded context
- WHEN "Hide context" is pressed
- THEN the context is hidden, no new requests go out, and across re-renders the
  value does not reappear until "Show in context" is pressed.

#### Scenario: Escape hides the context without a reload

- GIVEN an open card with loaded context
- WHEN Escape is pressed
- THEN the context is hidden and not reloaded, and focus stays on the
  "Show in context" button.

### Requirement: Context confirmation focus

Escape MUST cancel the confirmation prompt without sending a context request or closing
the inspector. Both cancellation and confirmation MUST return focus to the context button.
If a context refusal removes the focused button, focus MUST return to that finding's summary;
a refusal MUST NOT steal focus from another control.

#### Scenario: Escape cancels the pending context confirmation first

- GIVEN a confirmation prompt asking whether to show a line
- WHEN Escape is pressed in the prompt
- THEN the prompt closes, no context request is sent, and focus returns to "Show in context";
  the inspector stays open.

#### Scenario: Show restores context button focus

- GIVEN the confirmation prompt is open
- WHEN the operator presses "Show line"
- THEN the context request starts and focus returns to its context button.

#### Scenario: A refusal removes the focused context button

- GIVEN the context button holds focus while its request is pending
- WHEN the server returns a context refusal
- THEN the button disappears and the same finding's summary receives focus.
- AND if the operator moved focus to another control before the refusal, that focus is unchanged.

### Requirement: Found shows its value only for one lone candidate

The Found line MUST show the value only when there is exactly one candidate for the mask across
all span lines: zero, two, or more candidates MUST keep the mask with the note "exact value not
isolated". Short values (8 characters or fewer) MUST stay fully hidden.

#### Scenario: Three candidates on two lines show no value

- GIVEN the mask `ab…yz [10]`, span lines `ab123456yz` and
  `ab876543yz abABCDEFyz` (three candidates)
- WHEN the Found line renders after the window loads
- THEN the value is not shown: the mask appears with the note
  "exact value not isolated".

### Requirement: Evidence for the empty file inspector

The inspector MUST only say that streams checked a file when the matching catalog
row is clean and every selected stream confirms the check.

#### Scenario: No row or an incomplete row

- GIVEN an absent, failed, skipped or partially checked file with no findings
- WHEN the operator opens it
- THEN the inspector distinguishes unavailable evidence from incomplete checks.
