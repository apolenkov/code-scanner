# How the project is made

The ADRs record product decisions as the product owner's decisions, and
[CODEOWNERS](../.github/CODEOWNERS) assigns every file to the repository owner. AI
agents write the code and documents following the rules in
[AGENTS.md](../AGENTS.md): a specification change first, a failing test before new
code.

The public history starts from a single commit `3d284bf` (2026-12-04), a snapshot of
earlier work; the earliest ADR in it is dated 2026-09-22. The earlier history is not
published, so the repository cannot tell what share of the code agents wrote, and
this text does not name a share. On commit
[`c16d11d`](https://github.com/apolenkov/code-scanner/commit/c16d11d1c601cf451792727fc6abb3c4859950b0)
(2026-12-08), 16 of the 17 commits after the snapshot carry a Claude co-author
trailer.

The snapshot contains internal notes, for example plan item numbers in code
comments; [PR #1](https://github.com/apolenkov/code-scanner/pull/1) removes some of
them. [CONTRIBUTING.md](../CONTRIBUTING.md) directs changes into `main` through a PR
after the full local set of checks, and the [review rules](../REVIEW.md) require an
independent reviewer: they only list remarks, the author fixes them.

The decisions are recorded in [docs/adr/](adr/). These changed the project's
direction:

- [ADR 0008](adr/0008-triage-not-accepted.md) (2026-10-01) did not accept the
  `triage` mode: `laya` scores did not separate marked files from clean ones (AUC
  0.389), and triage cost more than a full check. The same day
  [ADR 0009](adr/0009-remove-laya-and-triage.md) removed `laya` and `triage` on the
  product owner's condition: if Laya does not help, it gets removed.
- [ADR 0011](adr/0011-pi-batch-default.md) made batched checking of small files the
  default mode: 41 model calls instead of 100. Recall 60 of 60 against 59 or 60 of
  60 when checking one file at a time. The agent warned that one file could suppress
  a finding in its neighbor; the product owner confirmed the default on 2026-10-01.
- [ADR 0023](adr/0023-pin-from-endpoint.md) allows pinning the model revision from
  the endpoint's data. The product owner accepted the residual risk on 2026-10-06
  without mitigations. The cache cannot notice a silent weight change, so with
  pinning enabled the preflight warns when a full scan without the cache has not run for 35
  days.

The reports behind ADRs 0008, 0009 and 0011 live outside the repository; other ADRs
reference the measurements in [docs/evidence](evidence).
