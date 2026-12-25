# 0006. Immutable manifest of the original file set

- Status: accepted
- Date: 2026-09-23
- Superseded: —

## Context

After a scan stops, the `files` table holds only the results of completed
groups. Files the queue never reached are absent, so a top-up run based on
`files` skips them. Rediscovering through the current Git index after repo
edits changes the original set.

## Decision

History keeps a separate immutable `scan_manifest`: relative path, Git mode
and, after reading, the original SHA-256. An atomic completeness marker
tells an empty set apart from a missing one. The orchestrator passes the full
sorted list before reading; a write error aborts the scan. The central and
local databases receive one list. Resume and top-up runs use the saved paths
and modes; new paths are not added even when a repository change is
confirmed. For old history without a manifest, a top-up run returns
`422 original-file-set-unavailable`.

## Alternatives

Rebuild the set from `files` or by rediscovering: rejected — it either loses
unprocessed files or grows the set.

## Consequences

- A top-up run covers all original files; the `files` table gains no fake
  verdicts.
- The schema requires a migration and writing the list in one transaction.
