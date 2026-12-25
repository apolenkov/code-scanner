# Code Scanner documentation

Working with the scanner:

- [checks.md](guides/checks.md): check streams and the `pi` cache.
- [usage.md](guides/usage.md): requirements, running, demo, exit codes, flags.
- [security.md](security/security.md): reports, the dashboard, untrusted config and `.env`.
- [demo.md](guides/demo.md): reviewing the demo report.
- [add-detector.md](guides/add-detector.md): how to add one more detector.
- [archive-check-limits.md](security/archive-check-limits.md): what gets checked in binary files and archives.
- [security-file-boundaries.md](security/security-file-boundaries.md), [security-dashboard.md](security/security-dashboard.md), [security-finding-access.md](security/security-finding-access.md): the details behind the SECURITY.md policy.
- [baseline.md](guides/baseline.md): a findings baseline for CI.
- [open-questions.md](open-questions.md): unresolved and unmeasured.

Development:

- [architecture.md](architecture/architecture.md): purpose, terms, flows, report and history.
- [architecture-diagrams.md](architecture/architecture-diagrams.md): diagrams by level.
- [layers-and-extension.md](architecture/layers-and-extension.md): layers, the detector port, extension points.
- [dashboard-scan-management.md](architecture/dashboard-scan-management.md): managing scans from the dashboard.
- [file-handling.md](architecture/file-handling.md): skips, archives and the cache.
- [security-invariants.md](security/security-invariants.md): the security-invariants checklist.
- [recall-measurements.md](development/recall-measurements.md): recall measurements.
- [development.md](development/development.md): checks and the document map.
- [release.md](release/release.md): building and verifying the release archive.
- [scale-smoke.md](development/scale-smoke.md): a load measurement of the local checks.
- [adr/README.md](adr/README.md): decisions (ADRs).
- [evidence/README.md](evidence/README.md): measurement summaries.
- [how-it-was-built.md](how-it-was-built.md): how the project is made.

In the repository root: [ONBOARDING.md](../ONBOARDING.md) (install, demo, new
detectors), [CONTRIBUTING.md](../CONTRIBUTING.md) (checks, code rules, process),
[SECURITY.md](../SECURITY.md) (reports and disclosure policy).
