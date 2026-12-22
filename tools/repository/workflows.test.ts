// Tests that every GitHub workflow stays manual, pinned and free of stored credentials.
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const directory = new URL("../../.github/workflows/", import.meta.url);
const files = readdirSync(directory).filter((name) => /\.ya?ml$/u.test(name));

const linesOf = (name: string): readonly string[] =>
  readFileSync(new URL(name, directory), "utf8").split("\n");

describe("every repository workflow", () => {
  it("covers the workflow directory", () => {
    expect(files).toContain("ci.yml");
    expect(files).toContain("release-sign.yml");
  });

  it.each(files)("%s starts only on manual dispatch", (name) => {
    const text = linesOf(name);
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

describe("every repository workflow supply chain", () => {
  it.each(files)("%s pins every action to a full commit SHA with a version comment", (name) => {
    const uses = linesOf(name)
      .map((line) => line.trim())
      .filter((line) => /^(?:- )?uses:/u.test(line));
    expect(uses.length).toBeGreaterThan(0);
    uses.forEach((line) => {
      expect(line).toMatch(/^(?:- )?uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/u);
    });
  });

  it.each(files)("%s does not keep the checkout token in the repository", (name) => {
    const text = linesOf(name).join("\n");
    const checkouts = text.match(/uses: actions\/checkout@/g) ?? [];
    const withoutToken = text.match(/persist-credentials: false/g) ?? [];
    expect(withoutToken).toHaveLength(checkouts.length);
  });

  it.each(files)("%s installs only from the lockfile", (name) => {
    const installs = linesOf(name).filter((line) => line.includes("pnpm install"));
    installs.forEach((line) => {
      expect(line).toContain("--frozen-lockfile");
    });
  });
});
