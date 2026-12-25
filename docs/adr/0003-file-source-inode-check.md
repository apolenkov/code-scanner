# 0003. Closing the realpath→open race with an inode check

- Status: accepted
- Date: 2026-09-25
- Superseded: —

## Context

`serve` and the scanner's file reads canonicalize the path with `realpath`,
check that it is inside the root, and only then open the file. A concurrent
directory rename between the check and `open` can swap the object: a file the
check never accepted gets read. Node has no `openat`/`RESOLVE_BENEATH`.

## Decision

After `realpath` and `stat`, the file is opened and the descriptor's `fstat`
is compared against the checked `stat` by the dev+inode pair. A mismatch in
`serve` returns 404; on a scanner read the file is classified as `missing`
(the checked object disappeared), not as an error. Exactly the inode accepted
by the check is served. No new dependencies.

## Alternatives

- Accept the documented limitation without hardening: still available, the
  rollback is one commit.
- Reading relative to a directory descriptor: not available in Node without
  native modules.

## Consequences

- The race window is closed without changing the response contract.
- Residual risk — inode reuse on the same filesystem between `stat` and
  `open`; without control over the filesystem it is unreachable for an
  attacker.
- The limitation is described in `SECURITY.md`.
