# Releasing a version

CI builds the project and checks the commit on a manual run
(`gh workflow run ci.yml`, ADR 0026); building the release archive stays local, and
the full check `pnpm check:full` runs locally by hand (the pre-push push set is
shorter). The release signature is produced by a separate workflow
[`release-sign.yml`](../../.github/workflows/release-sign.yml) in GitHub Actions:
run by hand on the release tag while the release is a draft, it adds a `cosign`
`bundle` in `keyless` mode to it. There is no interactive login of the releaser, no
personal key and no secrets.

Bump the version in one PR commit: `version` in the root `package.json` and in
`apps/cli/package.json`, `CLI_VERSION` in `apps/cli/src/args/args.ts`; the test
`args.test.ts` compares `CLI_VERSION` with `package.json`. After merging into `main`,
create an annotated tag on the current `main` and push it:
`git tag -a vX.Y.Z -m "code-scanner X.Y.Z"` and `git push origin vX.Y.Z`.

Build and check the archive from that tag in a temporary clone: the repository path
ends up in the `node_modules/.pnpm` directory names, and `verify` rejects an archive
built in your home folder.

```bash
d=$(mktemp -d /tmp/code-scanner-release.XXXXXX)
git clone --branch vX.Y.Z https://github.com/apolenkov/code-scanner.git "$d/src"
cd "$d/src"
pnpm install --frozen-lockfile
pnpm build
node tools/release/release-tarball.ts
(cd dist/release && shasum -a 256 -c code-scanner-X.Y.Z.tgz.sha256)
node tools/release/release-tarball.ts verify dist/release/code-scanner-X.Y.Z.tgz
```

`tools/release/release-tarball.ts` puts the archive and the checksum file
`code-scanner-X.Y.Z.tgz.sha256` into `dist/release`. It fails when the versions in
`package.json`, `apps/cli/package.json` and `CLI_VERSION` disagree, and when the
commit has a tag that is not `v<version>`. If there is no tag, the tag comparison is
skipped. Every archive entry gets the commit time, and the gzip header carries no
time or file name. `verify` checks the archive's file list, one date for all entries,
headers without a build account or time, and that no home-folder path (`Users`,
`home` or `root` at any depth) appears in names; then it runs `--version` and a scan
of a synthetic secret from an unpacked copy in a temporary directory outside the
repository. On Linux, use `sha256sum -c` instead of `shasum -a 256 -c`.

## Signing and publishing

The workflow [`release-sign.yml`](../../.github/workflows/release-sign.yml) in
GitHub Actions performs the signing. It starts only manually and only on the release
tag (`workflow_dispatch` → "Use workflow from: tag vX.Y.Z"); publishing the release
does not start it. The workflow gets a short-lived GitHub Actions OIDC token
(`id-token: write`), downloads the archive and `.sha256` from the release, checks the
checksum, signs the archive with `cosign sign-blob` in `keyless` mode, and before
uploading verifies the fresh `bundle` with `cosign verify-blob` using the exact
workflow identity and `issuer`. Only after this check does the workflow upload
`code-scanner-X.Y.Z.tgz.sigstore.json` to the release and verify the `bundle`
downloaded back once more.

There is no personal long-lived key, no secrets and no interactive login:
`sign-blob` gets a one-time key from Fulcio and leaves a public transparency entry
in `Rekor` under the GitHub Actions workflow identity.

The release order:

1. Build and check the archive per the blocks above.
2. Push the tag and create a GitHub release draft for it (do not publish). Attach
   exactly two files to the draft: `code-scanner-X.Y.Z.tgz` and
   `code-scanner-X.Y.Z.tgz.sha256`, for example
   `gh release create vX.Y.Z --draft --verify-tag <archive> <archive>.sha256`.
3. Run `Release signature` manually on the release tag and wait for a green run. It
   adds a third file to the draft — `code-scanner-X.Y.Z.tgz.sigstore.json`.
4. Check that the draft has exactly three assets and the workflow run is green, and
   only then publish the release: `gh release edit vX.Y.Z --draft=false`.

If the workflow fails, do not publish the draft and do not distribute the archive.
Open the log, fix the cause and rerun the workflow on the same tag by hand. It will
download the assets again, sign them, and replace the previous `bundle` only after a
successful check. A rerun is also needed if the release assets were replaced after
the first signing.

`SIGNER_IDENTITY` — the exact workflow identity for the tag:
`https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/vX.Y.Z`;
`SIGNER_ISSUER` — `https://token.actions.githubusercontent.com`. Both literals are
published in the "Release signing" table of
[SECURITY.md](../../SECURITY.md#release-signing) on the main branch. You must not
derive them from the `bundle` or the release assets.

Checking the downloaded set:

```bash
set -eu
TAG=vX.Y.Z
archive=code-scanner-X.Y.Z.tgz
SIGNER_IDENTITY="https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/${TAG}"
SIGNER_ISSUER=https://token.actions.githubusercontent.com
shasum -a 256 -c "$archive.sha256"
cosign verify-blob \
  --bundle "$archive.sigstore.json" \
  --certificate-identity "$SIGNER_IDENTITY" \
  --certificate-oidc-issuer "$SIGNER_ISSUER" \
  "$archive"
```

If any command fails, the installation stops: a new release has no silent fallback to
SHA-only checking.

Releases `v0.3.1` and earlier stay unsigned: for them only
`code-scanner-X.Y.Z.tgz` and `.sha256` apply, per the old instructions. Do not sign
or reissue them retroactively.

Unpacking and running — in
[ONBOARDING.md, "Installing from a release"](../../ONBOARDING.md#installing-from-a-release).
No package registry is used. The archive is not bit-for-bit reproducible: pnpm names
the `node_modules/.pnpm/…` directories after the build path, so the names inside the
archive contain the temporary clone's path.
