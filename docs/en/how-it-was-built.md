# How this project is built

The ADRs record product decisions as the product owner's, and
[CODEOWNERS](../../.github/CODEOWNERS) assigns every file to the repository owner.
Coding agents write code and documents
under the rules in [AGENTS.md](../../AGENTS.md): a spec change before a behaviour
change and a failing test before new code.

The public history starts with one
commit, `3d284bf` (2026-12-04), a snapshot of earlier work whose oldest ADR is
dated 2026-09-22. That earlier history is not published, so the repository
cannot show how much of the code the agents wrote, and this text gives no share.
At commit
[`c16d11d`](https://github.com/apolenkov/code-scanner/commit/c16d11d1c601cf451792727fc6abb3c4859950b0)
(2026-12-08), 16 of the 17 commits after the snapshot carry a Claude co-author
trailer.

The snapshot holds internal notes, such as plan ids in
code comments; [pull request #1](https://github.com/apolenkov/code-scanner/pull/1)
removes some of them. [CONTRIBUTING.md](../../CONTRIBUTING.md) sends changes to
`main` through pull requests after the full local check set, and the
[review rules](../../REVIEW.md) ask for an independent reviewer who only lists
findings; the author fixes them.

Decisions are recorded in [docs/adr/](../adr/). These changed the direction
of the project:

- [ADR 0008](../adr/0008-triage-not-accepted.md) (2026-10-01) did not accept
  the `triage` mode: `laya` scores did not separate labelled files from clean
  ones (AUC 0.389), and triage cost more than reviewing every file. The same day
  [ADR 0009](../adr/0009-remove-laya-and-triage.md) removed `laya` and
  `triage`, on the product owner's condition that Laya goes if it does not help.
- [ADR 0011](../adr/0011-pi-batch-default.md) made batch review of small
  files the default: 41 model calls instead of 100, with recall 60 of 60 against
  59 or 60 of 60 file by file. An agent raised the risk that one file can
  suppress a finding in its neighbour; the product owner confirmed the default
  on 2026-10-01.
- [ADR 0023](../adr/0023-pin-from-endpoint.md) can pin the model revision
  from the endpoint. The product owner accepted its residual risk on 2026-10-06
  without mitigations: the cache does not see a silent change of weights, so
  with pinning on, the preflight warns when no full scan without the cache has
  run for 35 days.

The reports behind ADR 0008, 0009 and 0011 are kept outside the repository;
other ADRs cite measurements in [docs/evidence](../evidence).
