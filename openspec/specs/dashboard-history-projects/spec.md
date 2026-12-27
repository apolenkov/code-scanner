# dashboard-history-projects Specification

## Purpose

This spec covers the Projects view and the directory browser inside the home folder.
Split out of `dashboard-history`; the shared rules for this area live there.

## Requirements

### Requirement: The Projects view on the client

The Projects view MUST group `ApiScanSummary` by `targetDir`: a card
with the latest scan, its status, the finding delta versus the previous scan (text + glyph),
a sparkline `<svg role="img" aria-label>` 60×16 over the latest scans,
and "Open" and "Scan now" buttons (the latter leads to New scan with the `path`). History MUST
group scans by project inside `<details>`, and search MUST stay
`type=search`. The `view=projects` parameter MUST be parsed and serialized
in the URL.

#### Scenario: A project card with a delta and a sparkline

- GIVEN two scans of one directory with 8 and 20 findings
- WHEN the Projects view is open
- THEN the card shows the latest scan, "+12 vs previous",
  and a 60×16 sparkline SVG with a text description.

### Requirement: Safe directory listing inside the home folder

`GET /api/fs?path=<abs>&hidden=0|1` MUST return `{path, parent, entries: [{name, path,
isGit}]}` only for directories, sorted by name. Without a server token the route MUST answer
403 `auth-required`. With no `path` it uses `os.homedir()` through an injected dependency;
the application layer MUST NOT read `process.env`.

#### Scenario: The folder listing needs a token and starts at home

- WHEN a client calls `GET /api/fs` with no `path`
- THEN against a server without a token the answer is 403 `auth-required`, and with a token — the
  home directory's folders, sorted by name, with `isGit`.

### Requirement: The home folder as the trust root

The home folder is the trust root: the server MUST check the `realpath` of the requested
directory and of every entry against the canonical root at path-component boundaries. At the
root, `parent` is `null`; there is no navigation above the root. An escape via an absolute path,
`..`, an encoded traversal, or a symbolic link in the requested path MUST return `403` with
`error.code = "outside-home"`.

#### Scenario: Home entries and hidden names

- GIVEN the home folder holds plain, hidden, and secret directories
- WHEN `/api/fs` is requested with no path, then with `hidden=1`
- THEN the first answer hides every dot-prefixed name; the second shows
  allowed hidden folders but never the secret ones.

#### Scenario: Escaping the trust root

- GIVEN a directory inside the home folder contains a link pointing out
- WHEN an outside path, a `..` escape, or `%2e%2e` is requested
- THEN the request is rejected as `403 outside-home` without revealing outside names.

### Requirement: Skipping outside entries in a listing

A listing entry whose canonical path turns out to be outside MUST be skipped silently: the
listing stays `200` without that entry and reveals no outside names. A nonexistent path MUST
return `404 not-directory`, a file instead of a directory `422 not-directory`, and a NUL or
relative path `422 invalid-request`. Every error uses the shared format `{error: {code, message}}`.

#### Scenario: An outside entry in the listing

- GIVEN a directory inside the home folder contains a link pointing out
- WHEN the listing of that directory is requested
- THEN the answer is `200` without the outside entry; the requested path
  itself does not change.

### Requirement: Hidden and forbidden directories

Hidden directories MUST be listed only with `hidden=1`; `.ssh`, `.gnupg`, `.aws`, and `.code-scanner`
MUST NOT be revealed under any `hidden` value, including symbolic links to them. A direct
request for a secret directory or its contents MUST be rejected with `403 outside-home`. The answer
MUST contain only names, paths, and `isGit` — no modification times, sizes, permissions, or file
contents.

#### Scenario: Secret folders never show, at any hidden value

- GIVEN the home folder has hidden folders, `.ssh`, and a link to it
- WHEN the client asks for the listing with `hidden=0` or `hidden=1`, or opens `.ssh` directly
- THEN plain hidden names appear only with `hidden=1`, secret ones are absent from the listing, and
  the direct request gets `403 outside-home`.

### Requirement: Telling isGit without running git

`isGit` means `.git` exists as a file or directory; a Git command MUST NOT be run to determine it.
The answer MUST be capped at 2000 entries; when cut, `truncated: true` is added. The route MUST
pass the shared Host, Origin, and token checks; the server still binds only to `127.0.0.1`.

#### Scenario: A capped answer and an origin check

- GIVEN a directory holds more than 2000 allowed subdirectories
- WHEN a request passes the shared access checks
- THEN the answer carries at most 2000 records and `truncated: true`;
  a request from a foreign Origin or Host is rejected, and a request without the required token
  gets no folder listing.

### Requirement: Reading the frozen list of planned files

`GET /api/scans/:id/planned` MUST return
`{paths: string[], truncated: boolean}` from the scan's `scan_manifest`
(ADR 0006), not from the current `git ls-files` and not from the `files` results.
The answer MUST carry at most 50,000 paths; a cut MUST show as
`truncated: true`. An unknown scan MUST return `404`; a scan with
`manifest_complete=0` MUST return `{paths: [], truncated: false}`.

#### Scenario: The working tree changed after the start

- GIVEN a full manifest was saved and a new tracked file was then added
- WHEN the client requests `planned`
- THEN the answer holds only the frozen paths, including ones not yet
  processed, without the new working-tree file.

#### Scenario: An incomplete or missing manifest

- GIVEN the scan exists but `manifest_complete=0`
- WHEN the client requests `planned`
- THEN an empty list comes back, with no rebuild from `files`.

#### Scenario: Capping a huge manifest

- GIVEN a full manifest holds more than 50,000 paths
- WHEN the client requests `planned`
- THEN 50,000 paths and `truncated: true` come back.

### Requirement: The canonical project path in CLI history

The CLI MUST save a new scan's `target_dir` as the target's `realpath`,
as the UI-launched run already does. Different links to one directory MUST NOT
become different project keys. No server route `/api/projects` is
needed: the client builds projects from history.

#### Scenario: CLI starts a scan through a symbolic link

- GIVEN the CLI argument path is a link to a repository
- WHEN the scan row is created in history
- THEN `target_dir` holds the repository's canonical path,
  matching the path of a scan launched through the UI.

### Requirement: The client port for the queue and the directory browser

The dashboard MUST request `GET /api/fs`, `GET /api/queue`,
`GET /api/queue/:ticketId`, and `POST /api/queue/:ticketId/cancel` through
`DashboardApi` with structural guards; the `POST /api/scans` answer MUST
be accepted in both shapes — `201 {id}` and `202 {ticketId, queued: true,
position}`. The `outside-home` and `not-directory` errors MUST reach the UI
as `ApiError` with the original code. Against a server without a queue (`404`)
the snapshot MUST read as empty, not as an error.

#### Scenario: A busy slot answers with a ticket, not a refusal

- GIVEN one scan is running
- WHEN the dashboard submits a valid new-scan request
- THEN the `202` answer becomes a waiting card, not a jump to scan
  details and not an `invalid-response`.

### Requirement: A directory browser inside the home folder

The folder picker dialog MUST open from the "Browse…" button of the target field, start from the
field's current path or the home folder, and live in the existing `ModalFrame`. The breadcrumbs
MUST carry `nav aria-label="Folder path"`, the list `role="listbox"` with `option`s (arrows,
Enter, Backspace — up), and Git repositories MUST be marked `⎇`.

#### Scenario: A path outside the home folder

- GIVEN the field holds a path outside the home folder
- WHEN the browser tries to open it
- THEN the dialog shows the home listing with an error
  warning and stays usable for picking.

### Requirement: Parts of the folder picker dialog

The dialog MUST support a "Show hidden" toggle, "Recent ▾" from history, "Select folder", an
"or paste a path" field, a fixed-height loading skeleton, `No subfolders` for an empty directory,
and a "Showing the first 2000 folders" note when `truncated`. An `outside-home` error MUST show
as a `role="alert"` "Folder is outside your home directory"; picking MUST put the path into Target
directory.

#### Scenario: A folder picked in the dialog lands in Target directory

- GIVEN the folder picker dialog is open
- WHEN the user walks the list, "Recent", or a pasted path and presses "Select
  folder"
- THEN the path lands in Target directory; an empty folder shows
  `No subfolders`, and a folder outside home shows the warning
  "Folder is outside your home directory".

### Requirement: The folder browser recovers after a move or an error

The dashboard's folder browser MUST show a skeleton only while a listing is pending. If the
request and an available fallback to home after a failure both failed, the dialog MUST show a
`role="alert"`, an enabled Cancel button, and a disabled Select folder; an unconfirmed path MUST
NOT be placed into the target. The existing hidden toggle, history, path input, and
Escape MUST keep working.

#### Scenario: The home request fails

- GIVEN the home folder picker is open
- WHEN the home listing is rejected
- THEN the skeleton goes away, an error shows, Cancel is enabled, Select folder is disabled.

### Requirement: Focus returns after a move

After moving from a focused list via Enter or Backspace, focus MUST return to the
first row of the new listing. An empty directory MUST focus the list with Backspace going
up, and a full failure MUST return focus to Cancel. If the user already moved focus to a
surviving control while waiting, a landing listing MUST NOT move focus.

#### Scenario: Both the folder request and the home fallback fail

- GIVEN a folder path is set
- WHEN the folder request and the following home request are rejected
- THEN an error shows and the unconfirmed path cannot be selected.

#### Scenario: Keyboard navigation in sequence

- GIVEN focus sits on a subdirectory row
- WHEN Enter opens the subdirectory and Backspace then returns up
- THEN after each listing the first row truly gets focus.

#### Scenario: An empty folder and a full failure after a move

- GIVEN focus sits on a subdirectory row
- WHEN the move opens an empty folder or ends in a full failure
- THEN focus stays usable: an empty list supports Backspace up, Cancel closes the failed dialog.

#### Scenario: The user keeps working while waiting

- GIVEN a move from a focused list is still awaiting an answer
- WHEN the user moves focus to the path field and the listing then lands
- THEN the path field keeps focus.

### Requirement: Focus while a listing loads

A load after toggling hidden folders, picking from history, or typing a path MUST NOT move
focus into the list on its own.

#### Scenario: A load does not steal focus from the controls

- GIVEN focus sits outside the folder list
- WHEN the user toggles hidden, picks a path from history, or types one and the list
  loads
- THEN focus does not jump into the list by itself.

### Requirement: Pagination outside collapsed projects

History MUST place the shared sentinel and Load more outside the collapsible project sections; loading the next pages MUST NOT require expanding the last project.
Overlapping pages MUST show each scan id once and advance by server row positions, not by
the number of distinct rows displayed.

#### Scenario: The last project is collapsed

- **WHEN** history holds several projects and pages remain
- **THEN** Load more and the sentinel sit outside details, and the next page appends as usual
