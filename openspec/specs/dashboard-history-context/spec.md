# dashboard-history-context Specification

## Purpose

This spec covers showing a line's context on an explicit request: the endpoint and the
client card. Split out of `dashboard-history`; the shared rules for this area live there.

## Requirements

### Requirement: Line context on an explicit request

`GET /api/scans/:id/context?path=<path>&line=<n>&end=<m>` MUST serve a window of file lines from
the scan commit's blob (`git cat-file blob <headSha>:<path>`, window `[line-3, end+3]`; `end` is
optional, `m ≤ n + 12`). The `radius` parameter (half-window, default 3, maximum 5) MAY replace
`end` for a single line; `end` and `radius` together MUST be rejected.

#### Scenario: Requesting a line window

- GIVEN a scan with the file in the manifest and valid `path` and `line`
- WHEN context is requested with `radius` for a single line or with `end`
- THEN with `end` the window is `[line-3, end+3]`; a `radius` up to 5 replaces `end` as the half-window of a single line; `end` and `radius` together are rejected.

### Requirement: Lines and headers of the context response

Every response line MUST carry its number, text no longer than 400 code points (`truncated: true`
when cut), and MUST replace control and bidi characters with a visible marker without shifting the
code point count. The 200 answer: `{hit: {start, end}, hitLine, fileSha, lines: [{n, text,
truncated}]}`, where `fileSha` is the sha256 of the decoded text. The answer MUST carry
`Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

#### Scenario: A successful 200 answer

- GIVEN a scan with the file in the manifest and valid `path` and `line`
- WHEN `GET /api/scans/:id/context` is requested with the header `X-Codescan-Request: 1`
- THEN the answer is 200 with `hit`, `hitLine`, `fileSha`, `lines`; headers `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

### Requirement: The order of context checks and the leak ban

The check order (each refusal is a JSON envelope with no side effects):

```text
1. Context off (`--no-auth`, empty token) → 403 `auth-required`; `GET /api/health` MUST answer `{ok: true, context: boolean}`, and with `context: false` the UI MUST NOT show the button.
2. Missing `X-Codescan-Request: 1` header (protection against cross-site reading through navigation) → 403 `forbidden`. The shared guard (Host/Origin/token) applies as on every route.
3. Scan not found → 404; the record has no `headSha` → 503 `context-unavailable`.
4. Invalid path (`..`, absolute, NUL, empty segments) or `line`/`end`/`radius` not integers in bounds → 422 `invalid-request`.
5. Path absent from this scan's `scan_manifest`, or its mode is not a file (symlink, gitlink) → 404 `not-found`: the answer MUST NOT distinguish "no such file" from "someone else's path".
6. The path's basename is on the refusal list (secret file types) → 422 `context-refused`, without the file text.
7. A second parallel request → 503 `context-busy` with `Retry-After: 1` (checked before the limit; a refused request does not enter the limit window).
8. More than 30 requests per minute per process → 429 `rate-limited`.
9. Reading only through `spawn`, no shell, as an argument array, pinned `core.fsmonitor=false`, allowlisted environment, a 1 MiB output cap, and a 10 s timeout (SIGKILL). Cap overflow → 422 `context-too-large`; any other git error → 503 `context-unavailable`.
10. `decodeFile` as in the scan: a binary or unrecognized file → 422 `context-binary`.
11. The sha256 of the decoded text does not match the manifest sha256 (when recorded) → 409 `context-mismatch`: the line numbers do not match what the scan saw.
12. `line`/`end` outside the file's line range → 422 `invalid-request`.
```

Line contents MUST NOT enter the DB, reports, `findings.json`/SARIF, SSE, exports, logs, or the
answers of other endpoints — only the answer of this endpoint. The path and the lines MUST NOT be
logged. The manifest read is only this scan's; nothing is written anywhere.

#### Scenario: --no-auth turns context off

- GIVEN a server started with `--no-auth`
- WHEN context or `GET /api/health` is requested
- THEN context answers 403 `auth-required`, and health answers
  `{ok: true, context: false}`.

#### Scenario: A path outside the manifest is indistinguishable from a missing one

- GIVEN a scan whose manifest holds one file
- WHEN context is requested for a path absent from the manifest
- THEN the answer is 404 `not-found` in one and the same shape in all cases.

#### Scenario: A changed file honestly answers mismatch

- GIVEN the scan commit's blob differs from the text the scan saw
  (the sha256 does not match)
- WHEN context is requested
- THEN the answer is 409 `context-mismatch`, with no file lines in it.

#### Scenario: A secret file is never shown

- GIVEN a path with basename `.pem` or `.env.local` is in the scan's manifest
- WHEN context is requested
- THEN the answer is 422 `context-refused` without the file text.

#### Scenario: A parallel request is refused

- GIVEN one context request is still reading the blob
- WHEN a second context request arrives
- THEN the second answers 503 `context-busy` with `Retry-After: 1`.

#### Scenario: Past the request limit

- GIVEN the process handled 30 context requests in a minute
- WHEN the next request arrives
- THEN the answer is 429 `rate-limited` without file text.

### Requirement: The line-context card on the client

The "Show in context" button (`aria-expanded`, `aria-controls`, `aria-keyshortcuts="c"`, focus
stays) MUST request the line window `GET /api/scans/:id/context` with the header
`X-Codescan-Request: 1` through `DashboardApi.context(scanId, path, line, radius)`. The
`asContext` guard checks the answer; it lives only in component memory (no `localStorage`, URL, or
cache); a stale answer is ignored; collapsing the card, switching the file or scan, and unmounting
MUST clear the context from the DOM.

#### Scenario: Collapsing removes context from the DOM

- GIVEN a loaded context window
- WHEN the card collapses
- THEN no line text is in the DOM.

### Requirement: Texts and check order of the context card

The check order and texts: `context:false` in `/api/health` → no button, the line "Context is off…".
High severity or `credential-secret` → an inline confirmation "This line may contain a live secret.
Show it on screen? [Show line] [Cancel]" with focus on Cancel; before "Show line" the request MUST
NOT go out and not a byte of context is in the DOM. `422` `context-refused` → "Not shown: key and credential
files are never displayed here…", and the button disappears for this finding.

#### Scenario: No button when context is off

- GIVEN a dashboard with `--no-auth` (`GET /api/health` answers `context: false`)
- WHEN the file inspector is open
- THEN there is no "Show in context" button, and the line "Context is off…" shows.

#### Scenario: High loads only after confirmation

- GIVEN a finding of severity high
- WHEN the card opens
- THEN no request goes out before "Show line" is pressed, and no line text is in the DOM.

### Requirement: States of the Found line and the context window

```text
The remaining codes → clear English texts with an action (`context-mismatch`, `context-too-large`, `auth-required`, 404, 429); "Try again" only for 503.
```

```text
States: idle with the label "Reads lines A–B from your repository. Nothing is saved."; loading "Reading…" (`aria-busy`, a 7-line skeleton `motion-safe:animate-pulse` after 150 ms); loaded "Hide context" plus a live "Context loaded, N lines".
```

```text
The window is a `<figure role="group">` with an `<ol>`: numbers `aria-hidden` + `user-select:none` (not copied), `white-space:pre-wrap`, `translate="no"`; the finding's line — a 3 px band, a ▶ glyph, `aria-current`, hidden text "finding line", the mask window in `<mark>` (underline + weight 600, not color alone); the match is searched by the client over code points, otherwise only the line is highlighted; `truncated` → "… (line truncated)"; the caption "This line is read from your repository and is not stored".
```

```text
The `--code-bg`/`--code-hit` tokens in both themes, ink contrast ≥ 4.9:1.
```

```text
Keyboard over the finding list (handler on the container, not `document`): `j`/`k` — focus across `<summary>`s, `c` — the current card's context, Esc — close the context with focus back on the button; no modifiers, outside editable fields, no conflict with `g`+letter or `/`.
```

After the context loads, the "Found" line MUST show the value itself when the mask window (start +
end + length N in code points) sits in the finding's line unambiguously: exactly one match across
the finding's span lines. Line boundaries of a multi-line span MUST be respected (the search runs
line by line, and a match across a newline MUST NOT count). With no match or more than one, the
mask stays and "exact value not isolated — see the highlighted line" is added.

#### Scenario: The Found line shows the value only on a single match

- GIVEN the user loaded a finding's context and the masked value is longer than 8
- WHEN the mask window is found once in the finding's lines
- THEN "Found" shows the value itself; with zero or more than one match the
  mask stays with the text "exact value not isolated — see the highlighted line".

### Requirement: Showing the value on a single match

After the context loads, the "Found" line MUST show the value itself when the mask window (start +
end + length N in code points) sits in the finding's line unambiguously: exactly one match across
the finding's span lines. Line boundaries of a multi-line span MUST be respected (the search runs
line by line, and a match across a newline MUST NOT count). Short values (mask length ≤ 8 or no
length) MUST stay fully hidden ("short value, fully hidden").

#### Scenario: An unambiguous value appears in the Found line

- GIVEN a low finding with the mask `Ba…V. [13]` and a loaded window where the
  finding's line contains the mask window exactly once in code points
- WHEN the window is loaded
- THEN the "Found" line shows the value itself in `<code>` instead of the mask,
  with the tag "read from your repository, not stored".

#### Scenario: Two matches keep the mask

- GIVEN a loaded window where the mask window sits twice in the finding's line
- WHEN the window is loaded
- THEN the "Found" line keeps the mask and shows the text "exact value not
  isolated — see the highlighted line", and the raw value is absent from the "Found" line.

### Requirement: The context value lives in memory

The value MUST live only in component state: not in `localStorage`, URLs, logs, or the DOM of a
closed card; collapsing the card, switching the file, and switching the finding MUST drop the value
from the DOM. Switching the file or scan MUST also clear this file-view session's context cache. On
an unambiguous match, the "Found" line shows the value itself instead of the mask (`<code>`, long
values wrap via `wrap-anywhere`) with the tag "read from your repository, not stored".

#### Scenario: Collapsing removes the value from the DOM

- GIVEN an unambiguous value shows in the "Found" line
- WHEN the card collapses
- THEN the value is gone from the DOM and the mask shows.

### Requirement: Context auto-loads when the card opens

Opening the card MUST auto-load context for severity low and medium when `health.context
=== true`, the finding kind is not `credential-secret`, and the file is not on the refusal list:
the request goes out without a button click after opening. For high and `credential-secret` the
auto-load MUST NOT run — as now: button and confirmation BEFORE the request. A 422
`context-refused` during auto-load MUST show as now (refusal text without lines, the button
disappears for this finding).

#### Scenario: A secret file is never shown

- GIVEN a finding in a file from the server's refusal list (for example `.pem`)
- WHEN context is requested
- THEN a refusal shows without line text, and the button is gone for this finding.

#### Scenario: High needs confirmation before the request

- GIVEN a finding of severity high
- WHEN the card is open
- THEN before "Show line" is pressed no request goes out and no line text is in the
  DOM; "Cancel" restores the button, and focus sat on "Cancel".

#### Scenario: Low auto-loads when opened

- GIVEN a finding of severity low, `health.context === true`, a kind other than
  `credential-secret`
- WHEN the card opens
- THEN the context request goes out without a button click.

### Requirement: A closed card and the request queue

A closed card MUST make no requests and MUST NOT hold context in the DOM (invariant S5).
The client MUST run at most one context request at a time: when several cards open quickly,
opening and loading take their turn through a client queue, without a storm. Reopening MUST NOT
re-request what this file-view session already loaded: a session cache in
component memory serves the window without a new request, and switching the file or unmounting MUST
clear the cache.

#### Scenario: Context is requested one at a time and never repeated

- WHEN the user quickly opens several cards and then reopens one already
  loaded
- THEN context requests go one at a time, the reopen sends no new request, and a
  closed card sends none at all.
