// Tests for the check of the test run result.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished } from "vitest";

import { allowedSkips } from "./allowed-skips.ts";
import { judgeRun } from "./reporter.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

const run = (source: string, minimum: number, filters: readonly string[] = []) => {
  const cwd = mkdtempSync(join(tmpdir(), "test-run-"));
  onTestFinished(() => {
    rmSync(cwd, { recursive: true, force: true });
  });
  writeFileSync(join(cwd, "sample.test.mjs"), source);
  // Vitest takes the settings from a default export; the shared file has named exports only.
  const config = join(cwd, "vitest.config.ts");
  const shared = JSON.stringify(join(root, "vitest.base.config.ts"));
  writeFileSync(config, `export { baseConfig as default } from ${shared};\n`);
  const args = [
    join(root, "node_modules/vitest/vitest.mjs"),
    "run",
    "--config",
    config,
    "--root",
    cwd,
    "--globals",
    "--maxWorkers=1",
    ...filters,
  ];
  const env = { ...process.env, TEST_MIN_EXECUTED: String(minimum) };
  return spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
};

const passing = 'test("runs", () => {});\n';

describe("run result", () => {
  it("passes when every test ran", () => {
    const result = run(passing, 1);
    expect(result.stderr).not.toContain("Test run rejected");
    expect(result.status).toBe(0);
  });

  it.each([
    { bad: "a skipped test", more: 'test.skip("silenced", () => {});', problem: "> silenced" },
    { bad: "a todo test", more: 'test.todo("later");', problem: "> later" },
    { bad: "too few tests", more: "", problem: "executed 1 tests, expected at least 2" },
  ])("fails on $bad", ({ more, problem }) => {
    const result = run(`${passing}${more}\n`, more === "" ? 2 : 1);
    expect(result.stderr).toContain(problem);
    expect(result.status).toBe(1);
  });

  it("has no floor for a run of chosen files", () => {
    expect(run(passing, 2, ["sample"]).status).toBe(0);
  });
});

const skip = { file: "a.test.ts", names: ["suite > case"], reason: "why" };
const test = { file: `${root}a.test.ts`, name: "suite > case", todo: false };

describe("named skips", () => {
  it("accepts a listed skip while its condition holds", () => {
    expect(judgeRun({ executed: 1, notRun: [test], minimum: 1 }, [skip])).toEqual([]);
    expect(
      judgeRun({ executed: 1, notRun: [test], minimum: 1 }, [{ ...skip, when: () => false }]),
    ).toHaveLength(1);
  });
});

describe("names of listed skips", () => {
  it.each([
    ["packages/e2e/src/live-canary.test.ts", "live canary > agw: a new test"],
    [
      "packages/detectors/src/oss/gitleaks-run/corp-toml.test.ts",
      "buildGitleaksConfig — real gitleaks binary: a new test",
    ],
  ])("rejects a new test of %s that shares words with a listed one", (file, name) => {
    const added = { file: `${root}${file}`, name, todo: false };
    expect(judgeRun({ executed: 1, notRun: [added], minimum: 1 })).toHaveLength(1);
  });

  it("matches the listed names whole", () => {
    for (const { file, names } of allowedSkips) {
      const added = names.map((name) => ({
        file: `${root}${file}`,
        name: `${name} and more`,
        todo: false,
      }));
      expect(judgeRun({ executed: 1, notRun: added, minimum: 1 }), file).toHaveLength(names.length);
    }
  });

  it("never accepts a todo test", () => {
    expect(
      judgeRun({ executed: 1, notRun: [{ ...test, todo: true }], minimum: 1 }, [skip]),
    ).toHaveLength(1);
  });

  it("rejects a floor that is not a number", () => {
    expect(judgeRun({ executed: 1, notRun: [], minimum: Number.NaN }, [])).toHaveLength(1);
  });
});
