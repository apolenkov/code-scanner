# SECURITY

code-scanner is a DLP audit tool: by definition it works with secrets and personal
data, so the security requirements for the tool itself are higher than usual.

## What counts as a vulnerability

- Unmasked secrets or full names leaking into logs, the cache, the central history
  or a report without `--reveal`. This flag controls report content, not permission to
  send data out.
- Sending text to a service that was not selected, or to an address other than the
  configured one. The selected AGW and `pi` receive file contents; an additional
  HTTP detector receives `{path, text}`. The `pi` stream also receives the
  configured internal domains (at most 50, domain-name-shaped values only) as a
  hint line in the same request to the configured gateway route: the recipient is
  the same, and the list is part of the `configHash` and the resume fingerprint.
- Bypassing the git-tracked boundary (reading untracked or ignored files).
- Network behavior outside the streams' egress list; `serve` on a non-loopback
  interface.
- Shell injection through custom command detectors; reading secrets from the config
  (only `headersEnv` → env).

## Boundaries and protections

- [File, archive and history-database read boundaries](docs/security/security-file-boundaries.md)
- [Dashboard security: directories, queue, checks](docs/security/security-dashboard.md)
- [Access to findings: suppression, serve, line context](docs/security/security-finding-access.md)

## Where to report

**Do not publish** a found vulnerability in an issue. Send a
[private report through GitHub](https://github.com/apolenkov/code-scanner/security/advisories/new).
If the form is unavailable, contact the owner directly. Attach the version or
commit, a minimal reproduction scenario and a description of the data that may have
leaked. We confirm within one business day. The deadline for a fix or a plan depends
on severity.

## Report handling

The `code-scanner-report-*/` directory and `findings.db` are sensitive artifacts
even in masked mode: keep them under owner-only permissions (`0700`), never commit
them, never put them in shared spaces. If a report exposes a live key or password,
revoke and replace it. For full names and other personal data, follow your internal
incident-response process.

The `oss` stream writes the unredacted gitleaks report to a temporary directory
`code-scanner-gitleaks-<pid>-*`, and before it starts it immediately removes such
directories of finished processes. The liveness check sees only its own PID space:
with a `/tmp` shared between containers, someone else's live scan looks dead and its
directory gets removed, and that scan's result is unreliable. In the shipped
deployment each job has its own `/tmp`; do not share it.

## Release signing

New release archives are signed by the workflow
[`.github/workflows/release-sign.yml`](.github/workflows/release-sign.yml) in
GitHub Actions in `keyless` mode: a one-time key, the public `Rekor` transparency
log and login through the GitHub Actions OIDC token. There is no personal key, no
secrets and no interactive login of the person releasing. The release process is in
[docs/release/release.md](docs/release/release.md#signing-and-publishing).

A consumer verifies the signature against two public literals: `SIGNER_IDENTITY` and
`SIGNER_ISSUER`. The trust anchor lives here, in this file on the main branch — not
in the `bundle` and not in the release assets: you cannot derive the values from the
thing you are checking.

| Variable          | Value                                                                                                                          | Who fills it in      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| `SIGNER_IDENTITY` | `https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/<tag>` (substitute the exact `vX.Y.Z`) | the signing workflow |
| `SIGNER_ISSUER`   | `https://token.actions.githubusercontent.com`                                                                                  | GitHub Actions       |

`SIGNER_IDENTITY` is the workflow's public identity, not a personal e-mail: the
signing certificate was issued by Fulcio for this URI, and the same string stays in
the public `Rekor` entry forever. Verification with any other identity or `issuer`
fails.

## What is NOT a vulnerability of the tool

Scanner findings in the target repository are work for `remediation-plan.md`, not a
code-scanner bug.

The `checkedByAll` counter in the detail and SSE contains only a non-negative safe
integer: the number of paths checked by all streams. Its computation uses the full
history snapshot that is already available; no paths or excerpts are added to the
response. The client rejects fractional, negative and unsafe numbers. Routes, file
system access, Host, Origin, token and mutation protection stay as they are; no new
configuration, database or secrets are required.
