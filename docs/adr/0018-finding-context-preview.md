# 0018. Showing the finding's line from the scan commit's blob (context preview)

- Status: accepted
- Date: 2026-10-05
- Superseded: —

## Context

Looking at a masked finding, the owner cannot tell where exactly it sits and
asks to show the line. The mask stays everywhere as it is, and the raw value
must not enter finding DTOs, the table, reports, the DB, SSE or exports. What
is needed is a "finding line in context" endpoint that reads a line window
from the repository on a button press and saves nothing. The scan reads the
worktree and hashes the decoded text, while `git show HEAD:path` gives the
commit, not the worktree — with uncommitted edits the line numbers may not
match what the scan saw.

## Decision

- **Read the scan commit's blob**, not the worktree: `git cat-file blob
<headSha>:./<path>` (no shell, as an argument array, pinning
  `core.fsmonitor=false`, environment per an allowlist, a 1 MiB output cap, a
  10 s timeout). `cat-file blob` applies no textconv or filters and emits
  exactly the blob the commit points at.
- **Verify against what the scan saw**: the blob is decoded by the same
  `decodeFile` as in the scan and hashed by sha256 of the decoded text; a
  mismatch with the sha256 in the scan's manifest gives an honest 409
  `context-mismatch`, not swapped lines.
- **Read only this scan's tracked files**: the path must be in the scan's
  `scan_manifest` with a file mode (symlink and gitlink — 404); secret file
  types (one list on the server) — always 422 `context-refused` without text.
- **Save nothing**: lines live only in the endpoint's response
  (`Cache-Control: no-store`); they never enter the DB, reports,
  `findings.json`/SARIF, SSE, exports or logs. With `--no-auth` the endpoint
  answers 403 `auth-required`, and health reports `context: false` so the UI
  hides the button.

## Alternatives

- **Read the worktree through `file-source.io.ts` with the same sha256
  check.** Rejected as the main path: the worktree may have changed after the
  scan, and then nearly every view would hit 409; the scan commit is stable.
  If commit-vs-worktree mismatches turn out frequent in practice (uncommitted
  edits, CRLF/LFS filters), the decision can be swapped to reading the
  worktree with the same verification — the guarantees are the same, without
  spawn.
- **Return the mask position inside the line (columns).** Rejected:
  `FindingSpan` stores lines only, and columns would break `normalizeAll`, the
  cache and history rows; the position inside the line is computed client-side
  from the mask.
- **Cache lines on the server.** Rejected: every view is a fresh request,
  there is nothing to keep, and a cache would open a new leakage channel.
- **Show secret file types on a button press.** Rejected: `.pem`, `.env` and
  the like are never shown — only the path, and the line by hand in an editor.

## Consequences

- A commit-vs-scanned-worktree mismatch gives 409, not swapped lines; a
  re-scan cures it.
- The response holds only a line window with sanitization (≤ 400 code points
  per line, control and bidi characters — as `U+FFFD`); the server never knows
  and never reveals the finding's raw value.
- The ban on showing the raw value in the `dashboard-history-context` spec is
  narrowed to finding DTOs, the table, reports, the DB, SSE and exports; the
  context endpoint is the single exception on an explicit action.
