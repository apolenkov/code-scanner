// Tests for release signing documentation.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const readRepoFile = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const release = readRepoFile("docs/release.md");
const contributing = readRepoFile("CONTRIBUTING.md");
const onboarding = readRepoFile("ONBOARDING.md");
const security = readRepoFile("SECURITY.md");
const changelog = readRepoFile("CHANGELOG.md");

describe("release signing documentation", () => {
  it("signs the published archive in GitHub Actions", () => {
    expect(release).toContain(".github/workflows/release-sign.yml");
    expect(release).toContain("`id-token: write`");
    expect(release).toContain("`keyless`");
    expect(release).toContain("входа выпускающего");
    expect(release).toContain("cosign sign-blob");
    expect(release).toContain("cosign verify-blob");
    expect(release).toContain("code-scanner-X.Y.Z.tgz.sigstore.json");
    expect(release).not.toContain("release` типа `published`");
    expect(release).toContain("публикация релиза его не запускает");
  });

  it("checks the checksum before signing", () => {
    const downloadAt = release.indexOf("скачивает из релиза архив");
    const signAt = release.indexOf("cosign sign-blob");
    expect(downloadAt).toBeGreaterThanOrEqual(0);
    expect(signAt).toBeGreaterThan(downloadAt);
    expect(release).toContain("проверяет\nконтрольную сумму");
  });

  it("publishes exactly the signature as the CI asset", () => {
    expect(release).toContain("ровно два файла");
    expect(release).toContain("ровно три");
    expect(release).toContain("code-scanner-X.Y.Z.tgz");
    expect(release).toContain("code-scanner-X.Y.Z.tgz.sha256");
    expect(release).toContain("code-scanner-X.Y.Z.tgz.sigstore.json");
    expect(release).toContain("не распространяйте архив");
  });
});

describe("release signing order", () => {
  it("publishes the release only after the bundle is attached", () => {
    const draftAt = release.indexOf("--draft --verify-tag");
    const signAt = release.indexOf("Запустите `Release signature` вручную");
    const publishAt = release.indexOf("--draft=false");
    expect(draftAt).toBeGreaterThan(-1);
    expect(signAt).toBeGreaterThan(draftAt);
    expect(publishAt).toBeGreaterThan(signAt);
    expect(release).not.toContain("Опубликуйте\n   релиз.");
    expect(release).toContain("workflow_dispatch");
  });
});

describe("release signing links", () => {
  it("links CONTRIBUTING to the runbook", () => {
    expect(contributing).toContain("docs/release.md#подпись-и-публикация");
    expect(contributing).toContain(".github/workflows/release-sign.yml");
    expect(contributing).toContain("code-scanner-X.Y.Z.tgz.sigstore.json");
    expect(contributing).toMatch(/без\s+входа\s+выпускающего/);
  });

  it("pins the trusted signer in SECURITY.md", () => {
    const identity =
      "https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/<тег>";
    expect(security).toContain(identity);
    expect(security).toContain("https://token.actions.githubusercontent.com");
    expect(security).toContain("SIGNER_IDENTITY");
    expect(security).toContain("SIGNER_ISSUER");
    expect(security).not.toContain("<identity подписанта");
    expect(security).toContain("Fulcio");
    expect(release).toContain("SECURITY.md#подпись-релизов");
    expect(onboarding).toContain("SECURITY.md#подпись-релизов");
  });

  it("keeps the signer identity a public workflow URI", () => {
    expect(security).toContain("публичная идентичность workflow");
    expect(security).not.toContain("отдельной релизной учётной записью");
    expect(security).toContain("`Rekor`");
    expect(release).toContain("нельзя");
    expect(release).toContain("выводить из `bundle`");
  });
});

describe("release verification documentation", () => {
  it("verifies before extracting the archive", () => {
    expect(onboarding).toContain('cosign verify-blob --bundle "$archive.sigstore.json"');
    expect(onboarding).toContain('--certificate-identity "$SIGNER_IDENTITY"');
    expect(onboarding).toContain('--certificate-oidc-issuer "$SIGNER_ISSUER"');
    expect(onboarding).toContain(
      "https://github.com/apolenkov/code-scanner/.github/workflows/release-sign.yml@refs/tags/vX.Y.Z",
    );

    const verifyAt = onboarding.indexOf("cosign verify-blob");
    const extractAt = onboarding.indexOf("tar xzf");
    expect(verifyAt).toBeGreaterThanOrEqual(0);
    expect(extractAt).toBeGreaterThan(verifyAt);
  });

  it("keeps install steps as separate list items", () => {
    expect(onboarding).toContain("\n4. Распакуйте и запустите:");
    expect(onboarding).not.toContain("неподписанные. 4.");
    // The verification block belongs to list item 3, so it is indented.
    expect(onboarding).toMatch(/\n {3}```bash\n {3}cosign verify-blob/);
  });

  it("fails closed instead of falling back to SHA-only", () => {
    expect(release).toContain("молчаливого перехода на проверку только по SHA нет");
    expect(onboarding).toContain("молчаливого перехода на проверку только по SHA нет");
    expect(onboarding).toContain("не распаковывайте архив");
  });
});

describe("release signing legacy notes", () => {
  it("keeps legacy unsigned releases explicit", () => {
    expect(release).toMatch(/v0\.3\.1`?\s+и более ранние/);
    expect(release).toContain("неподписанными");
    expect(onboarding).toMatch(/v0\.3\.1`?\s+и более ранние/);
    expect(onboarding).toContain("неподписанные");
  });

  it("mentions CI signing in the changelog", () => {
    expect(changelog).toContain("Release signature");
    expect(changelog).toContain("no owner login");
  });
});
