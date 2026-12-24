// Tests that the manual release steps in the documents stay safe and name the real signer.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const readRepoFile = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const release = readRepoFile("docs/release/release.md");
const onboarding = readRepoFile("ONBOARDING.md");
const security = readRepoFile("SECURITY.md");
const workflow = readRepoFile(".github/workflows/release-sign.yml");

// Shell and placeholder expansions are literals in the files, not templates.
const tagVariable = "$" + "{TAG}";
const issuer = /SIGNER_ISSUER: (\S+)/u.exec(workflow)?.[1] ?? "no issuer in the workflow";
const identity = "https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml";

const commands = [
  "cosign verify-blob",
  '--certificate-identity "$SIGNER_IDENTITY"',
  '--certificate-oidc-issuer "$SIGNER_ISSUER"',
];

describe("trusted signer", () => {
  it("publishes in SECURITY.md the identity and issuer of the signing workflow", () => {
    expect(workflow).toContain(`/.github/workflows/release-sign.yml@refs/tags/${tagVariable}`);
    expect(security).toContain(`${identity}@refs/tags/<тег>`);
    expect(security).toContain(issuer);
  });

  it.each([
    ["ONBOARDING.md", onboarding, "vX.Y.Z"],
    ["docs/release/release.md", release, tagVariable],
  ])("verifies with that identity in %s", (_name, text, tag) => {
    expect(text).toContain(`${identity}@refs/tags/${tag}`);
    expect(text).toContain(issuer);
    commands.forEach((command) => {
      expect(text).toContain(command);
    });
  });
});

describe("release signing order", () => {
  it("verifies the signature before extracting the archive", () => {
    const verifyAt = onboarding.indexOf("cosign verify-blob");
    expect(verifyAt).toBeGreaterThanOrEqual(0);
    expect(onboarding.indexOf("tar xzf")).toBeGreaterThan(verifyAt);
  });

  it("publishes the release only after the draft is signed", () => {
    const draftAt = release.indexOf("--draft --verify-tag");
    const signAt = release.indexOf("`Release signature`");
    expect(draftAt).toBeGreaterThanOrEqual(0);
    expect(signAt).toBeGreaterThan(draftAt);
    expect(release.indexOf("--draft=false")).toBeGreaterThan(signAt);
  });
});
