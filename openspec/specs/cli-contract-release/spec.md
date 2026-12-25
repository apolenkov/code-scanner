# cli-contract-release Specification

## Purpose

This spec describes the local build of release tarballs for the CLI and what must not end up in them. It was split out of `cli-contract`; the shared requirements for the area live there.

## Requirements

### Requirement: Local build of the release tarball

The release tarball SHALL be built locally with `node tools/release/release-tarball.ts`
after `pnpm build`; the repository CI SHALL NOT build a release tarball and SHALL NOT publish a
tarball or a checksum file. The only release asset CI adds is the signature created by the
requirement "Principle and permissions of the release signing workflow".

#### Scenario: Build matches the version

- **WHEN** on a `main` commit with version `1.2.3`, tagged `v1.2.3`,
  `pnpm build` and `node tools/release/release-tarball.ts` have run
- **THEN** `dist/release/` contains `code-scanner-1.2.3.tgz` and
  `code-scanner-1.2.3.tgz.sha256`, and `bin/code-scanner --version` from the
  unpacked tarball prints `1.2.3`

### Requirement: Contents of the release tarball

The tarball `dist/release/code-scanner-X.Y.Z.tgz` SHALL be self-contained: the directory
`code-scanner-X.Y.Z/` with `bin/code-scanner`, a `VERSION` file, the built CLI, the `dashboard`
and `viewer` resources, the Pi profile and production dependencies only; running it needs only
Node, `git` and `gitleaks` in PATH.

#### Scenario: Running from the unpacked tarball

- **WHEN** the tarball is unpacked into an empty directory and `gitleaks` is in PATH
- **THEN** `bin/code-scanner scan <repository> --streams oss` works without a
  clone, `pnpm` or a build and does not crash on module imports

### Requirement: Version and release tag agreement

The version in the root `package.json`, in `apps/cli/package.json` and in `CLI_VERSION` SHALL
match, otherwise the build SHALL end with a non-zero code and a divergence message; if the commit
is tagged, the tag SHALL match `v<version>`. The checksum SHALL be written to
`code-scanner-X.Y.Z.tgz.sha256` and verified before unpacking. The tarball SHALL NOT contain
`.env*`, `*.db`, `code-scanner-report-*`, `.git`, `.worktrees` or dev dependencies.

#### Scenario: Versions diverge

- **WHEN** the version in `apps/cli/package.json` differs from the root
  `package.json` version or from `CLI_VERSION`
- **THEN** the build ends with a non-zero code, the message names both
  values, no tarball is built

#### Scenario: The tag on the commit does not match the version

- **WHEN** `HEAD` is tagged `v1.2.4` while the version everywhere is `1.2.3`
- **THEN** the build ends with a non-zero code, the message names the tag and
  the expected `v1.2.3`

### Requirement: Verifying the tarball with the verify command

The check `node tools/release/release-tarball.ts verify <tarball>` SHALL end with a
non-zero code on forbidden paths and SHALL run the unpacked tarball in a temporary directory
outside the repository: `--version` SHALL print the version from `VERSION`, and scanning a
synthetic repository SHALL find one finding.

#### Scenario: A forbidden file in the tarball

- **WHEN** a built tarball contains `.env`, `.git/` or a `*.db` file
- **THEN** `node tools/release/release-tarball.ts verify <tarball>` ends with a
  non-zero code and lists those paths

### Requirement: Release tarball without builder account names

A release tarball recipient MUST see for every tar entry the numeric owner and
group `0`, without build-machine account or group names and without extended
attributes. `release-tarball.ts verify` MUST reject a tarball that breaks this.

#### Scenario: tarball headers are neutral

- GIVEN a tarball built by a user with an arbitrary name and uid
- WHEN running `tar -tvf` and `release-tarball.ts verify`
- THEN the owner and group of every entry are `0`, the check passes.

### Requirement: Release tarball without build-machine dates and paths

A release tarball recipient MUST see for every tar entry the same modification time, equal to
the build commit time, with no time in the gzip header, and MUST NOT see the builder's home
directory path in entry names. A home directory path is a build path containing a `Users`, `home`
or `root` folder at any depth (including `/var/home`). `release-tarball.ts verify` MUST reject a
tarball with differing entry dates, a time or a file name in the gzip header, or such a path in
entry names.

#### Scenario: tarball dates are neutral

- **GIVEN** the prepared tree's files were modified at different times
- **WHEN** the tarball is built and checked with `release-tarball.ts verify`
- **THEN** every entry carries the commit time, the gzip header has no time, the check passes.

#### Scenario: build from a home directory

- **GIVEN** the repository lies inside a home directory
- **WHEN** a tarball built there is checked with `release-tarball.ts verify`
- **THEN** the check ends with a non-zero code and names the reason without the path itself.

#### Scenario: home directory not at the root

- **GIVEN** a tarball whose entry names carry the build path through `/var/home`
- **WHEN** it is checked with `release-tarball.ts verify`
- **THEN** the check ends with a non-zero code.

### Requirement: Principle and permissions of the release signing workflow

A new release tarball SHALL be signed in the GitHub Actions workflow `.github/workflows/release-sign.yml` in `keyless` mode, without an interactive login of the releaser, a personal long-lived key or secrets. The workflow SHALL obtain a GitHub Actions OIDC token (`permissions: id-token: write`) and SHALL have permission to upload a release asset (`contents: write`). The workflow SHALL run only manually on a release tag (`workflow_dispatch`); publishing a release SHALL NOT trigger it.

#### Scenario: Manual run on a tag

- **WHEN** the releaser re-runs `release-sign.yml` manually with the release
  tag
- **THEN** the workflow signs the same tarball and replaces the `bundle` only after
  a successful verification, and the old `bundle` does not stay next to the new one

### Requirement: Inputs, tarball and signing command of the release

The tag SHALL match the pattern `v<X.Y.Z>`, and the tarball name SHALL be `code-scanner-X.Y.Z.tgz`. The workflow SHALL download from that same release exactly the tarball and the `code-scanner-X.Y.Z.tgz.sha256` file and SHALL verify the checksum before signing. Building the tarball, the checksum file or any other release asset in CI SHALL NOT happen. The signature SHALL be created with `cosign sign-blob --yes --bundle "$archive.sigstore.json" "$archive"` on the exact downloaded tarball.

#### Scenario: Manually signing a release draft

- **GIVEN** a GitHub release draft for tag `vX.Y.Z` with assets `code-scanner-X.Y.Z.tgz` and
  `code-scanner-X.Y.Z.tgz.sha256`
- **WHEN** the releaser ran the workflow manually on that tag, and the workflow downloaded
  the assets, verified the checksum, signed the tarball and verified the `bundle` with the
  expected `identity` and `issuer`
- **THEN** the draft gets exactly one new asset,
  `code-scanner-X.Y.Z.tgz.sigstore.json`, re-verified after upload

### Requirement: Bundle verification before and after upload

Before upload the workflow SHALL verify the fresh `bundle` with `cosign verify-blob` using exact
literals: the identity `https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/<tag>` and the `issuer` `https://token.actions.githubusercontent.com`. Only after a successful check SHALL the workflow upload exactly one new asset to the release — `code-scanner-X.Y.Z.tgz.sigstore.json` — and SHALL verify the downloaded-back `bundle` with the same `cosign verify-blob`.

#### Scenario: The bundle is verified before and after upload

- **GIVEN** a release with a tarball, a checksum file and a fresh `bundle`
- **WHEN** the workflow verified the `bundle` with the expected `identity` and `issuer` and uploaded `code-scanner-X.Y.Z.tgz.sigstore.json`
- **THEN** the downloaded-back `bundle` passes `cosign verify-blob` again with the same literals

### Requirement: Signing errors and re-signing a release

On any error — a bad tag, a missing tarball or checksum file, a checksum mismatch, a signing or
verification error, an upload error — the workflow SHALL end with a non-zero code and SHALL NOT
upload the `bundle`. A partial asset set SHALL NOT be published. Re-signing SHALL replace the
previous `bundle` of that tag only after the new one verifies successfully.

#### Scenario: A verification error publishes no signature

- **GIVEN** a checksum mismatch, a `cosign` error or an `identity`/`issuer`
  mismatch
- **WHEN** the workflow ends the verification step with a non-zero code
- **THEN** the `bundle` is not uploaded, the release stays unsigned, and the releaser
  does not distribute the tarball

### Requirement: Independent signing truth at install time

The expected `SIGNER_IDENTITY` and `SIGNER_ISSUER` SHALL be an independent truth: exact public
literals in the `SECURITY.md` of the main branch. They SHALL NOT be derived from the `bundle` or
the release assets. For a new release, a missing expected `.sigstore.json` or an
`identity`/`issuer` mismatch SHALL stop the installation before unpacking; there SHALL be no
fallback to SHA-256-only verification.

#### Scenario: A consumer verifies the signature before unpacking

- **GIVEN** a new release with a `.tgz`, a `.sha256` and a `.sigstore.json`
- **WHEN** the consumer takes `SIGNER_IDENTITY` and `SIGNER_ISSUER` from the
  `SECURITY.md` of the main branch
- **THEN** before calling `tar` it verifies the SHA-256 and `cosign verify-blob` with these
  literals; with a missing signature or a mismatch the install
  stops without unpacking and without a fallback to SHA-only checks

### Requirement: Signing only for new releases

The requirement SHALL apply to new releases only. Releases `v0.3.1` and earlier SHALL stay
unsigned: their assets SHALL NOT be re-issued, retroactively signed or rewritten, and the previous
SHA-256 verification still applies to them.

#### Scenario: Old releases stay unsigned

- **GIVEN** releases `v0.3.1` and earlier
- **WHEN** documentation or the releaser refers to their assets
- **THEN** they stay unsigned, are not re-issued and are verified with the
  previous SHA-256 instructions
