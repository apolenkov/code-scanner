// Tests that every GitHub workflow stays manual, pinned and free of stored
// credentials. Only the weekly bug and vulnerability scan starts on its own
// (ADR 0026, allowed by the owner on 2026-12-25).
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const directory = new URL("../../.github/workflows/", import.meta.url);
const files = readdirSync(directory).filter((name) => /\.ya?ml$/u.test(name));

// The only workflows allowed to start on a schedule.
const scanFiles = new Set(["codeql.yml", "scorecard.yml"]);

const linesOf = (name: string): readonly string[] =>
  readFileSync(new URL(name, directory), "utf8").split("\n");

// Lines of the `on:` block: from `on:` to the next top-level line. A workflow
// without that block is a parse error, not a silently empty trigger list.
const onBlockOf = (lines: readonly string[]): string[] => {
  const start = lines.indexOf("on:");
  if (start === -1) throw new Error("workflow has no `on:` block");
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^[^\s#]/u.test(line));
  return end === -1 ? rest : rest.slice(0, end);
};

// Trigger names of the block, one per key indented under `on:`, e.g. `schedule:`.
const triggersOf = (block: readonly string[]): string[] =>
  block.filter((line) => /^ {2}\S/u.test(line)).map((line) => line.trim());

// Cron entries of the block in any of the three quote forms: double quotes,
// single quotes and no quotes.
const cronsOf = (block: readonly string[]): string[] =>
  block
    .map((line) => line.trim())
    .flatMap((line) => {
      const match = /^- cron: (?:"([^"]*)"|'([^']*)'|(\S.*))$/u.exec(line);
      const cron = match?.[1] ?? match?.[2] ?? match?.[3];
      return cron === undefined ? [] : [cron];
    });

// Weekly means fixed minute and hour on one weekday: `37 3 * * 1`.
const weeklyCron = /^\d{1,2} \d{1,2} \* \* [0-7]$/u;

const sameTriggers = (left: readonly string[], right: readonly string[]): boolean =>
  [...left].sort().join(",") === [...right].sort().join(",");

// Returns why the workflow may not start like this; empty means allowed.
const startProblems = (name: string, lines: readonly string[]): string[] => {
  const block = onBlockOf(lines);
  const crons = cronsOf(block);
  const scan = scanFiles.has(name);
  const allowed = scan ? ["schedule:", "workflow_dispatch:"] : ["workflow_dispatch:"];
  const checks: readonly (readonly [boolean, string])[] = [
    [sameTriggers(triggersOf(block), allowed), `must start only on ${allowed.join(" ")}`],
    [crons.length === (scan ? 1 : 0), `has ${String(crons.length)} cron lines`],
    [crons.every((cron) => weeklyCron.test(cron)), "must run once a week on a fixed weekday"],
  ];
  return checks.filter(([passes]) => !passes).map(([, problem]) => `${name}: ${problem}`);
};

describe("every repository workflow", () => {
  it("covers the workflow directory", () => {
    expect(files).toContain("ci.yml");
    expect(files).toContain("release-sign.yml");
    expect(files).toContain("codeql.yml");
    expect(files).toContain("scorecard.yml");
  });

  it.each(files)("%s starts only manually or on its one weekly scan schedule", (name) => {
    expect(startProblems(name, linesOf(name))).toEqual([]);
  });
});

// A codeql-shaped workflow with the given cron lines under a `schedule:` key.
const scanWorkflow = (crons: readonly string[]): string[] => [
  "name: CodeQL",
  "on:",
  "  schedule:",
  ...crons.map((cron) => `    - cron: ${cron}`),
  "  workflow_dispatch:",
  "jobs: {}",
];

describe("the weekly schedule rule", () => {
  it("rejects a schedule in any other workflow", () => {
    const foreign = [
      "name: Extra",
      "on:",
      "  schedule:",
      '    - cron: "37 3 * * 1"',
      "  workflow_dispatch:",
      "jobs: {}",
    ];
    expect(startProblems("extra.yml", foreign)).not.toEqual([]);
  });

  it("rejects anything but one weekly cron in a scan workflow", () => {
    const start = ["name: CodeQL", "on:"];
    const end = ["jobs: {}"];
    const two = [...start, "  schedule:", '    - cron: "37 3 * * 1"', '    - cron: "47 3 * * 1"'];
    const daily = [...start, "  schedule:", '    - cron: "37 3 * * *"'];
    const none = [...start, "  workflow_dispatch:"];
    expect(startProblems("codeql.yml", [...two, ...end])).not.toEqual([]);
    expect(startProblems("codeql.yml", [...daily, ...end])).not.toEqual([]);
    expect(startProblems("codeql.yml", [...none, ...end])).not.toEqual([]);
  });
});

describe("the `on:` block parser", () => {
  it("counts a single-quoted cron, so two schedules still fail", () => {
    const workflow = scanWorkflow(['"37 3 * * 1"', "'47 3 * * 1'"]);
    expect(startProblems("codeql.yml", workflow)).not.toEqual([]);
  });

  it("reads a weekly cron in any of the three quote forms", () => {
    ['"37 3 * * 1"', "'37 3 * * 1'", "37 3 * * 1"].forEach((quoted) => {
      expect(startProblems("codeql.yml", scanWorkflow([quoted]))).toEqual([]);
    });
  });

  it("fails on a workflow without an `on:` block", () => {
    expect(() => startProblems("codeql.yml", ["name: CodeQL", "jobs: {}"])).toThrow(/`on:`/u);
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

// `github.event.repository` is absent on a schedule event, so `toJSON` of it
// compared to 'false' skips the weekly run: the gate must stay a plain negation.
describe("the visibility gate of the scheduled scans", () => {
  it.each([...scanFiles])("%s gates visibility without toJSON", (name) => {
    const text = linesOf(name).join("\n");
    expect(text).not.toContain("toJSON(github.event.repository.private)");
    expect(text).toMatch(/^ {4}if: \$\{\{ !github\.event\.repository\.private \}\}$/mu);
  });
});
