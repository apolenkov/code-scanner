// Tests for the release signing GitHub workflow.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../../.github/workflows/release-sign.yml", import.meta.url),
  "utf8",
);

// Shell parameter expansions are literals in the workflow, not templates.
const shellVar = (name: string): string => "$" + `{${name}}`;

describe("release signature workflow", () => {
  it("runs on a published release and manually on a tag", () => {
    expect(workflow).toContain("release:\n    types: [published]");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("refs/tags/*");
    expect(workflow).toContain(String.raw`^v[0-9]+\.[0-9]+\.[0-9]+$`);
  });

  it("asks for the OIDC token and release upload rights", () => {
    expect(workflow).toContain("id-token: write");
    expect(workflow).toContain("contents: write");
  });

  it("checks the checksum before signing", () => {
    const downloadAt = workflow.indexOf("gh release download");
    const checksumAt = workflow.indexOf("sha256sum -c");
    const signAt = workflow.indexOf("cosign sign-blob");
    expect(downloadAt).toBeGreaterThanOrEqual(0);
    expect(checksumAt).toBeGreaterThan(downloadAt);
    expect(signAt).toBeGreaterThan(checksumAt);
  });
});

describe("release signature workflow signing", () => {
  it("installs a pinned cosign", () => {
    expect(workflow).toMatch(/sigstore\/cosign-installer@[0-9a-f]{40} # v\d+\.\d+\.\d+/);
    expect(workflow).toMatch(/cosign-release: v\d+\.\d+\.\d+/);
  });

  it("signs keylessly and verifies the exact identity and issuer", () => {
    expect(workflow).toContain("cosign sign-blob --yes --bundle");
    expect(workflow).toContain(
      `https://github.com/${shellVar(
        "GITHUB_REPOSITORY",
      )}/.github/workflows/release-sign.yml@refs/tags/${shellVar("TAG")}`,
    );
    expect(workflow).toContain('--certificate-identity "$identity"');
    expect(workflow).toContain('--certificate-oidc-issuer "$SIGNER_ISSUER"');
    expect(workflow).toContain("SIGNER_ISSUER: https://token.actions.githubusercontent.com");
  });
});

describe("release signature workflow upload", () => {
  it("publishes only the verified bundle and checks it after upload", () => {
    const uploadAt = workflow.indexOf("gh release upload");
    expect(uploadAt).toBeGreaterThanOrEqual(0);
    expect(workflow).toContain(
      `release/code-scanner-${shellVar("RELEASE_VERSION")}.tgz.sigstore.json`,
    );
    expect(workflow.indexOf("cmp ", uploadAt)).toBeGreaterThan(uploadAt);
    expect(workflow.indexOf("Verify the published bundle")).toBeGreaterThan(uploadAt);
  });

  it("pins the repository for gh without a checkout", () => {
    // The job has no actions/checkout, so gh cannot read a git remote.
    // GH_REPO makes every gh command resolve the repository from the event.
    expect(workflow).toMatch(/^ {6}GH_REPO: \$\{\{ github\.repository \}\}$/m);

    const steps = workflow.split(/^ {6}- name: /m).slice(1);
    const ghSteps = steps.filter((step) => step.includes("gh release "));
    expect(ghSteps).toHaveLength(3);
    ghSteps.forEach((step) => {
      expect(step).not.toMatch(/^ {8}GH_REPO:/m);
    });
  });
});

describe("release signature workflow assets", () => {
  it("does not build release assets in CI", () => {
    expect(workflow).not.toContain("pnpm build");
    expect(workflow).not.toContain("release-tarball.ts");
    expect(workflow).not.toContain("actions/checkout");
  });
});
