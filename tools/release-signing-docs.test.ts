import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const readRepoFile = (path: string): string =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Shell parameter expansion is a literal in the docs, not a template.
const shellRef = (name: string): string => "$" + `{${name}:?}`;

describe("release signing documentation", () => {
  const release = readRepoFile("docs/release.md");
  const contributing = readRepoFile("CONTRIBUTING.md");
  const onboarding = readRepoFile("ONBOARDING.md");

  it("signs and verifies the exact archive", () => {
    expect(release).toContain(
      'cosign sign-blob --bundle "$archive.sigstore.json" "$archive"',
    );
    expect(release).toContain(
      'cosign verify-blob --bundle "$archive.sigstore.json"',
    );
    expect(release).toContain(
      `--certificate-identity "${shellRef("SIGNER_IDENTITY")}"`,
    );
    expect(release).toContain(
      `--certificate-oidc-issuer "${shellRef("SIGNER_ISSUER")}"`,
    );
    expect(release).toContain("archive=dist/release/code-scanner-X.Y.Z.tgz");
  });

  it("publishes exactly three verified assets", () => {
    expect(release).toContain("Только после успешного завершения");
    expect(release).toContain("ровно три файла");
    expect(release).toContain("code-scanner-X.Y.Z.tgz");
    expect(release).toContain("code-scanner-X.Y.Z.tgz.sha256");
    expect(release).toContain("code-scanner-X.Y.Z.tgz.sigstore.json");
  });

  it("links CONTRIBUTING to the runbook", () => {
    expect(contributing).toContain("docs/release.md#подпись-и-публикация");
    expect(contributing).toContain("code-scanner-X.Y.Z.tgz.sigstore.json");
  });

  it("verifies before extracting the archive", () => {
    expect(onboarding).toContain(
      'cosign verify-blob --bundle "$archive.sigstore.json"',
    );
    expect(onboarding).toContain(
      `--certificate-identity "${shellRef("SIGNER_IDENTITY")}"`,
    );
    expect(onboarding).toContain(
      `--certificate-oidc-issuer "${shellRef("SIGNER_ISSUER")}"`,
    );

    const verifyAt = onboarding.indexOf("cosign verify-blob");
    const extractAt = onboarding.indexOf("tar xzf");
    expect(verifyAt).toBeGreaterThanOrEqual(0);
    expect(extractAt).toBeGreaterThan(verifyAt);
  });

  it("pins signer identity and fails closed", () => {
    expect(release).toMatch(/отдельным\s+аутентифицированным\s+каналом/);
    expect(release).toContain("нельзя выводить из `bundle`");
    expect(onboarding).toContain("отдельным аутентифицированным каналом");
    expect(onboarding).toContain("Не выводите их");
    expect(onboarding).toContain(
      "молчаливого перехода на проверку только по SHA нет",
    );
  });

  it("keeps legacy unsigned releases explicit", () => {
    expect(release).toMatch(/v0\.3\.1`?\s+и более ранние/);
    expect(release).toContain("неподписанными");
    expect(onboarding).toMatch(/v0\.3\.1`?\s+и более ранние/);
    expect(onboarding).toContain("неподписанные");
  });
});
