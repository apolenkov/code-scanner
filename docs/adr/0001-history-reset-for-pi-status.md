# 0001. Resetting history v6 when adding the Pi selection status

- Status: accepted
- Date: 2026-09-28
- Superseded: 0028 (partially: the v6 database reset)

Scope: CodeScanner history and cache only. In early records the stage was
called C8. The original text is in the `code-scanner-completion` delta
(Git history, commit `3d284bf`).

## Context

The stage adds to the stored result a per-path Pi selection status and
reason, Laya assessments per SHA group, and source-bound Pi reviews.
Carrying the existing v6 history over would need migration and compatibility
work beyond this MVP. The owner explicitly allowed a controlled reset of the
v6 state owned by CodeScanner and dropping compatibility with v1 reports.

## Decision

New history databases are created straight away with the next schema version
(v7 then, v8 now); v6 rows are not migrated. Only the exact default path
`~/.code-scanner/history.db` is reset, and only after checks: the owner is
the current user, the directory is real and protected, the file is a regular
file with a single link, `user_version=6`, exact CodeScanner v6 table,
column, type and index names, no user views or triggers. The verified tables
are dropped and the new schema is created in one SQLite transaction. Any
other path, version, symbolic link, foreign owner or extra schema object is
rejected with the database untouched.

The cache directory is kept: old entries count as misses. Pi results without
a confirmed immutable model revision and route fingerprint are neither read
from the cache and history nor written to them.

## Alternatives

- Migrate v6 → v7: rejected as compatibility work outside this MVP's scope.
- Reset any v6 database at any path: rejected, risk of deleting someone
  else's data.

## Consequences

- The existing verified default v6 history is dropped on first open;
  unsupported databases are left alone.
- Reading v1 JSON reports was removed; new reports use v2.
- Until trusted Pi revision and route pins exist, every Pi run re-runs.
