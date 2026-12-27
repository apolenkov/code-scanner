# dashboard-history-preflight Specification

## Purpose

This spec covers the scan launch form and the pre-start check of stream and tool
availability. Split out of `dashboard-history`; the shared rules for this area live
there.

## Requirements

### Requirement: The Tools panel

The panel MUST replace the gate rows: `<h2>Tools</h2>`, a `<ul>` of state rows, fixed
order AGW, Pi, oss (other streams alphabetically after). A stream's state MUST read from
the counters, not from the scan status: `waiting` (quiet and not stalled), `running`, `stalled`,
`done` (settled ≥ total, no errors), `failed` (settled ≥ total, 0 checked, errors present), `done
with errors` (settled ≥ total, both checked files and errors), `stopped short` (terminal, settled <
total).

#### Scenario: A finished oss does not read as running

- GIVEN a live scan with `oss` 26/26 and no errors
- WHEN the Tools panel renders
- THEN the oss row reads "✓ oss · done", not "running".

#### Scenario: A failed AGW reads as failed, with a reason

- GIVEN a scan where `agw` has 26 `agw-auth` errors
- WHEN the Tools panel renders
- THEN the AGW row reads "! AGW · failed" with text about revoked access
  and a "0 left" counter; the overall outcome is Completed with errors when
  the other streams finished.

### Requirement: The look of stream state rows

Always glyph + word; color is secondary. A row MUST carry: a bar across the full column width
(`✓` fill, `⊘` and `!` hatched), counters "✓N ⊘M !K · settled N of T · R left" (`tabular-nums`),
"last result HH:MM" / "no result for N min" / "waiting for the first result" (whenever there is
something to say), and the error reason in dictionary words.

#### Scenario: A stream row tells its results

- WHEN a scan runs and the user looks at a stream row
- THEN the state and "settled N of T" are visible; a stuck one shows "no result for N min",
  otherwise "last result HH:MM", or, for a waiting one, "waiting for the first result", otherwise the
  phrase is absent.

### Requirement: oss tool sub-rows in the panel

Under the oss row — sub-rows only for the sub-tools chosen in `request.ossTools` (gitleaks, fio
names): with per-file counters, and without them with the oss state and an honest "via oss" tag;
with no `ossTools` both are drawn. The right column — an empty slot for Retry/Skip: placeholder
buttons MUST NOT be there. The footnote reads "live via stream/poll".

#### Scenario: Only chosen tools under oss

- GIVEN the request carries `ossTools: ["gitleaks"]`
- WHEN the stream panel is open
- THEN under oss sits only gitleaks: `✓N ⊘M !K` or "via oss"; with no `ossTools` there are two.

### Requirement: A plain-word dictionary of error reasons

The dictionary `model/error-words.ts` MUST give every code in `SAFE_DIAGNOSTIC_CODES` an entry
`{what, why, fix, scope}` (`setup | transient | file | internal`) naming only environment variable
names; a test MUST check coverage of every code returned by core's exported
`listSafeDiagnosticCodes()`. An unknown code MUST give a safe fallback text
with the code name.

#### Scenario: Every allowlist code has wording

- GIVEN the allowlist returned by `listSafeDiagnosticCodes()`
- WHEN the coverage test runs
- THEN every code resolves to non-empty what/fix, and an unknown code
  resolves to fallback text carrying the code name.

### Requirement: The agw-auth error sentence

`agw-auth` MUST sound like revoked access ("rejected the credentials", "access may have been
removed or the key expired", "Choose other streams or ask for access.") and MUST NOT say "key
missing". Problem spots groups MUST build on the pair (stream, code) and sort `setup > transient >
file > internal`, then by file count.

#### Scenario: agw-auth reads as revoked access

- GIVEN files unchecked with code `agw-auth`
- WHEN the user looks at Problem spots
- THEN the setup group comes first; `agw-auth` reads as access revoked or key expired.

### Requirement: Glyphs, tool chips, and the file inspector

FOUND: `▲` high, `◆` medium, `○` low (unchanged). COULDN'T CHECK: `!` (`sev-medium`,
the word "couldn't check"). `✕` stays only for a crashed scan/outcome. Every file row MUST
carry chips (see the requirement "The Problem spots and Tree sections in the scan details");
the finding group order and `WORST_RANK` do not change — findings are not hidden, `!` draws
next to them.

#### Scenario: 'couldn't check' stands apart from a finding

- GIVEN one tool could not check a file that holds other tools' findings
- WHEN the user looks at the file row
- THEN `!` "couldn't check" sits next to the findings, and the findings stay visible.

### Requirement: The file header and chips in the inspector

The file header in the inspector MUST show the same chips and, on error, a "What it means"
explanation in dictionary words (stream, what, why, fix, code chip). The chip's `aria-label` reads
"Tool: state".

#### Scenario: A file with a failed AGW reads clearly

- GIVEN a file that `agw` could not check (`agw-auth`) while the other
  streams are clean
- WHEN the tree and the file inspector are open
- THEN the row shows chips with `!` on AGW and `✓` on the rest, and the inspector
  shows "What it means" about revoked access; there is no `✕` in the row.

### Requirement: Checking stream availability before the start

`GET /api/streams?check=1` MUST be an authorized route under the shared guard, MUST require the
header `X-Codescan-Request: 1` (without it — 403: the request runs probes and calls AGW with the
user's key, and a plain cross-site GET carries no Origin, so under `--no-auth` the guard alone is
not enough; the static answer without `check=1` needs no header) and MUST return `{options:
StreamOption[]}`.

#### Scenario: An unavailable AGW is switched off before the start

- GIVEN `ui` without `AGW_API_KEY` and the dashboard open on New scan
- WHEN the form requests `GET /api/streams?check=1`
- THEN AGW is deselected and disabled, "No AGW key is set" shows under it,
  and the "Local only (oss)" preset starts oss.

#### Scenario: A repeat inside the cache does not hit services

- GIVEN a check just finished
- WHEN the form requests `GET /api/streams?check=1` without `fresh=1`
- THEN the answer comes from memory (up to 5 minutes), with no new external calls.

#### Scenario: A check without the marker header is refused

- GIVEN `ui --no-auth` and a request arriving from a third-party site without the
  `X-Codescan-Request: 1` header
- WHEN `GET /api/streams?check=1&fresh=1` is requested
- THEN the answer is 403, with no probes and no AGW calls; with the header the answer is
  the usual one. The guard reads the path with the router's own function, so this holds
  for every path that reaches the route.

### Requirement: The state, reason, and checkedAt fields

Every `preflight`/`toolPreflight` MUST carry `state: ok | unavailable | unknown` and `checkedAt`,
and when `state` is not `ok` also an English `reason` sentence. Compatibility: `ok:
true` means a selectable stream (`ok` or `unknown`), `ok: false` an unavailable one; the new
fields are optional for old servers. Checks MUST run in parallel, the page ceiling is about 20 s,
and a slow stream MUST NOT block the others.

#### Scenario: A stuck check answers unknown

- GIVEN credentials (`AGW_API_KEY`, `AGW_USER_ID`) and the AGW address are set, but AGW does not answer
- WHEN `GET /api/streams?check=1` is requested
- THEN within 15 seconds `agw` shows `state: "unknown"`, `ok: true`, and `checkedAt`.

### Requirement: Cache and timeouts of the stream check

There MUST be at most one check in flight; the result MUST be cached for 5 minutes in process memory;
`check=1&fresh=1` MUST bypass the cache. Timeouts MUST be everywhere: AGW and Pi — hard ones.

#### Scenario: Re-check skips the cache

- GIVEN the cache is fresh
- WHEN `check=1&fresh=1` is requested
- THEN the checks run again.

### Requirement: Checking AGW availability

- AGW MUST be checked with one minimal authorized call through the existing AGW client (text "ping", no new HTTP client and no copy of the auth logic): no key — `unavailable` "No AGW key is set"; 401/403 — `unavailable` with one shared sentence from a common source (the same one in the client dictionary); network or timeout — `unknown` "Could not reach AGW".

#### Scenario: No network to AGW — the stream stays selectable with a warning

- GIVEN the key is set but AGW does not answer (network or timeout)
- WHEN the form requests the check
- THEN AGW stays selectable with status `unknown` "Could not reach AGW".

### Requirement: A local Pi check with no network

- Pi: the program and profile files are checked locally, with no network; the provider and the key are checked by the scan start; the model host's availability MUST NOT be checked; when the local checks pass, the answer MUST be `unknown` "Pi is installed but a live answer is only confirmed when a scan runs", not `ok`.
- oss MUST be checked per tool as now (gitleaks `--version`, fio names available).

#### Scenario: A set key is not checked before the start

- GIVEN the AGW key is set but the service answers 401/403
- WHEN the form requests `GET /api/streams?check=1`
- THEN AGW is unavailable with the sentence "Anonymization gateway rejected the
  credentials — access may have been removed or the key expired"; there is no
  neutral "credentials are checked when the scan starts" tag.

#### Scenario: Pi is honestly unknown

- GIVEN the Pi program and profile are in place
- WHEN the form requests the check
- THEN Pi is selectable with status `unknown` and a sentence about a live
  answer being confirmed only by a run.

### Requirement: Keeping the reason string safe

- The `reason` MUST name only variable names and the origin — no key values, no full URLs, and no paths outside `piProfileDir`. Git is checked by the scan start: this check MUST NOT run git, and a hung git MUST NOT delay the answer. Without `check=1` the route MUST serve the old static answer.

#### Scenario: A URL requesting an unavailable stream deselects it with a tag

- GIVEN a URL with `streams=agw` is open and the check says `agw.state=unavailable`
- WHEN the form applies availability
- THEN AGW is deselected, with the tag "deselected: unavailable" visible.

### Requirement: An honest New scan form

On open the form MUST automatically run the check and show a status line per stream:
"checking…", then "available", "unavailable: \<reason\>" (deselected, disabled), or "unknown:
\<reason\>" (selectable with a warning). The phrase "credentials are checked when the scan starts"
MUST be absent. An "AGW rejected in scan #…" flag from localStorage MUST serve only as a fallback
when the live check returned `unknown`; the live check MUST be the source of truth.

#### Scenario: Partial unavailability does not block the launch

- GIVEN `agw` (unavailable) and `pi` (available) are chosen
- WHEN the form shows Start
- THEN "will run without: agw" is visible, the button is enabled, and the POST goes
  out with only `streams: ["pi"]`.

### Requirement: The oss availability status

The `oss` status MUST be `available` only when at least one tool is confirmed; if none is
confirmed and some checks ran past the time ceiling, the status is `unknown`, not `available`.
Presets and "Start scan" MUST honor the result: unavailable streams are not chosen; when the
runnable set is empty, Start is blocked with a clear explanation. The pin note MUST be one clear
sentence without `modelRevision`/`routeFingerprint`/`--config` in the main text, plus a
`<details>` "How to pin".

#### Scenario: Not one stream available

- GIVEN every chosen stream is unavailable
- WHEN the form shows Start
- THEN the button is blocked with an explanation that no streams are available.

### Requirement: The Re-check button and readable statuses

"Re-check" MUST run the check again, bypassing the cache. Statuses MUST read in text, not
by color alone; the check result MUST be announced through `aria-live="polite"`; keyboard
control MUST NOT break. The rest (the runnable-filter Start, clearing the start error, the
`details.issues` list, localStorage in try/catch, the "Local only (oss)" and "oss + Pi" presets)
MUST stay.

#### Scenario: A start error lists the problems

- GIVEN POST `/api/scans` answered `preflight-failed` with
  `details.issues`
- WHEN the form shows the error
- THEN a list of issues per stream shows with "Checks run again on Start",
  and no generic sentence replaces the list.

#### Scenario: Re-check refreshes the statuses

- GIVEN statuses are shown
- WHEN Re-check is pressed
- THEN a cache-bypassing request goes out and the statuses update.

### Requirement: Re-check preserves keyboard focus

The Re-check button MUST remain mounted and focused during a fresh request or its result while it has keyboard focus. While checking, repeat activation and preset selection MUST be blocked.

#### Scenario: Keyboard activation during a slow check

- **GIVEN** Re-check has keyboard focus and the check request has not settled
- **WHEN** Re-check is activated and then the request settles
- **THEN** focus stays on Re-check, and no second request starts during the check.

### Requirement: details.issues in preflight-failed

The `preflight-failed` answer MUST carry `details.issues` listing problems per stream, each
issue MUST also go to `options.warn`. The form MUST draw the list, not a generic sentence. The
raw stderr of a probe that ran and failed MUST go only to `options.warn` (the operator's
terminal), with terminal control sequences stripped; in `details.issues` a fixed sentence MUST
stand in its place. Addresses that the scanner itself forms MUST print in both channels through
`safeOrigin`.

#### Scenario: The problems show both in the log and in the form

- GIVEN a scan starts without `AGW_API_KEY` and `AGW_USER_ID`
- WHEN the preflight fails
- THEN the answer carries `issues` naming both, warn fired for each,
  and the form shows both lines.

#### Scenario: A probe's raw stderr only in the terminal

- GIVEN a gitleaks probe failed and returned stderr with service text
- WHEN the preflight fails
- THEN `warn` received a line with that text, and `details.issues` carries
  the fixed phrase `probe failed` without it.

### Requirement: Choosing available tools after a recheck

The client MUST drop from the submitted set those OSS tools a recheck marked unavailable, while
keeping the chosen available tools.

#### Scenario: Some tools went unavailable

- **WHEN** Re-check reports the chosen gitleaks unavailable while the chosen fio is available
- **THEN** the gitleaks checkbox turns off, and Start sends only fio
