// Tests for the light pull request GitHub workflow.
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/pr.yml", import.meta.url), "utf8");

const lines = workflow.split("\n");
// Template openers and shell array expansions are literals in the workflow.
const templateOpen = "$" + "{{";
const filesExpansion = '"$' + '{files[@]}"';

const jobsSection = workflow.slice(workflow.indexOf("\njobs:\n"));
const jobBlocks = jobsSection.split(/^ {2}(?=[a-z][a-z-]*:$)/m).slice(1);

describe("pull request workflow triggers", () => {
  it("starts only on manual dispatch", () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_dispatch:\n\npermissions:/m);
  });

  it("never runs untrusted pull request code with repository secrets", () => {
    expect(workflow).not.toContain("pull_request_target");
    expect(workflow).not.toContain("secrets.");
  });

  it("cancels a superseded run of the same ref", () => {
    expect(workflow).toMatch(/^concurrency:\n {2}group: pr-checks-\$\{\{ github\.ref \}\}\n/m);
    expect(workflow).toContain("cancel-in-progress: true");
  });
});

describe("pull request workflow permissions", () => {
  it("grants the token read access to contents only", () => {
    expect(workflow).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    expect(workflow).not.toMatch(/: write$/m);
    expect(workflow).not.toContain("permissions: write-all");
  });

  it("does not keep the checkout token in the repository", () => {
    const checkouts = workflow.match(/uses: actions\/checkout@/g) ?? [];
    const withoutToken = workflow.match(/persist-credentials: false/g) ?? [];
    expect(checkouts.length).toBeGreaterThan(0);
    expect(withoutToken).toHaveLength(checkouts.length);
  });

  it("passes no event data into shell scripts", () => {
    // Only the concurrency group is a template; scripts read plain shell data.
    const templates = lines.filter((line) => line.includes(templateOpen));
    expect(templates).toEqual([`  group: pr-checks-${templateOpen} github.ref }}`]);
    expect(workflow).not.toMatch(/github\.event\./);
    expect(workflow).not.toContain("github.head_ref");
  });
});

describe("pull request workflow pins", () => {
  it("pins every action to a full commit SHA with a version comment", () => {
    const uses = lines.map((line) => line.trim()).filter((line) => line.startsWith("- uses: "));
    expect(uses.length).toBeGreaterThan(0);
    uses.forEach((line) => {
      expect(line).toMatch(/^- uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    });
  });

  it("installs only from the lockfile", () => {
    const installs = workflow.match(/pnpm install.*$/gm) ?? [];
    expect(installs.length).toBeGreaterThan(0);
    installs.forEach((line) => {
      expect(line).toContain("--frozen-lockfile");
    });
  });
});

describe("pull request workflow weight", () => {
  it("keeps every job short", () => {
    expect(jobBlocks.length).toBeGreaterThan(1);
    jobBlocks.forEach((block) => {
      const limit = /^ {4}timeout-minutes: (\d+)$/m.exec(block);
      expect(limit).not.toBeNull();
      expect(Number(limit?.[1])).toBeLessThanOrEqual(5);
    });
  });

  it("leaves the heavy gate to the manual workflows and the pre-push hook", () => {
    const heavy = [
      "pnpm build",
      "pnpm audit",
      "pnpm mutation",
      "pnpm test:ci",
      "pnpm coverage",
      "pnpm check:full",
      "pnpm docs:links",
      "gitleaks",
    ];
    heavy.forEach((command) => {
      expect(workflow).not.toContain(command);
    });
  });

  it("lints only the changed files on a pull request", () => {
    expect(workflow).toContain("fetch-depth: 2");
    expect(workflow).toContain("git diff --name-only -z --diff-filter=ACMR HEAD^1 HEAD");
    expect(workflow).toContain(filesExpansion);
  });
});

describe("every repository workflow", () => {
  const directory = new URL("../.github/workflows/", import.meta.url);
  const files = readdirSync(directory).filter((name) => /\.ya?ml$/u.test(name));

  it("covers the workflow directory", () => {
    expect(files).toContain("release-sign.yml");
  });

  it.each(files)("%s starts only on manual dispatch", (name) => {
    const text = readFileSync(new URL(name, directory), "utf8").split("\n");
    const start = text.indexOf("on:");
    const end = text.findIndex((line, index) => index > start && /^[a-z]/u.test(line));
    const triggers = text
      .slice(start + 1, end)
      .filter((line) => /^ {2}\S/u.test(line))
      .map((line) => line.trim());
    expect(start).toBeGreaterThanOrEqual(0);
    expect(triggers).toEqual(["workflow_dispatch:"]);
  });
});
