# 0028. Cutting the classifier gate and history migrations

- Status: accepted
- Date: 2026-12-07
- Superseded: —

Replaces, in ADR 0001, only the v6 database reset, and in ADR 0015 and 0017
only bringing old schemas up by migrations. Replaces entirely, without
separate files, the decisions on the gate:

- 0012: measurement of the "cheap classifier, then Pi" cascade;
- 0013: a gate before Pi at an explicit address, a classifier error sends the
  file to Pi;
- 0014: the gate on by default when the address is set and the service answers;
- 0020: a direct model request with a gate instead of Pi is measured and not
  accepted, Pi stays.

The measurement numbers — [`docs/evidence/classifier-gate.md`](../evidence/classifier-gate.md).

## Context

Version 0.1.0 ships for the first time; it has no earlier installs or history
databases. The classifier gate before `pi` required a separate Kev-model
service that a reader of the repository does not have. The history migration
ladder and the v6 database reset served only databases from source builds
before the first release.

## Decision

- The classifier gate is removed entirely, together with its measurement
  stand. The `piGate` configuration section is rejected as an unknown key, the
  removed flags as unknown arguments, and the gate's environment variables are
  not read.
- `kev-latest` is removed from the floating-tag list: it was the gate's model
  name.
- The portable `findings.db` gets a `request_json` rebuilt from the known
  fields of the request snapshot. An unreadable snapshot exports as `NULL`.
- History opens only schema v12 and creates a new one with a single set of
  definitions. Another version and a non-empty database without a version mark
  are rejected with an error; the file is not modified.
- The schema number stays 12: numbering from 1 would collide with the old
  database's mark.

## Alternatives

- Keep the gate off by default. Refused: no one can verify code, settings and
  a stand for a service that is not within reach.
- Rebuild an old database automatically. Refused: deleting data without a
  request is not allowed, and 0.1.0 has no users with such a database.

## Consequences

- ADR 0019 and 0021 stand: the `pi` stream does not change. The stand they
  reference is gone, and their measurements are reproducible only from Git
  history.
- The rest of ADR 0001 applies: `pi` results without pins are not reused,
  reports are written in the v2 format.
- In ADR 0015 and 0017 only the part about bringing old schemas up by
  migrations is revoked.
- Reading previous values inside schema v12 (ADR 0009) is unchanged.
- The next schema change must add a migration from v12: refusing other
  versions does not mean migrations are gone forever.
- ADR 0027 stands: the gate decision's key was one consumer of `sha256Hex`,
  the others remain.
