import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { test } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const bytes = 18;

const fixture = (cwd: string) => {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (...args: string[]) =>
    execFileSync("/usr/bin/git", args, { cwd, env, stdio: "pipe" });
  const scan = (expected: number, parameters = "") => {
    const result = spawnSync(
      join(root, "node_modules/.bin/lefthook"),
      ["run", "pre-commit", "--job", "secrets", "--no-auto-install"],
      { cwd, env: { ...env, GIT_CONFIG_PARAMETERS: parameters }, encoding: "utf8" },
    );
    assert.equal(result.status, expected);
    return result.stdout + result.stderr;
  };
  return { git, scan, env };
};

test("staged scan blocks colored findings and Git warnings", () => {
  const cwd = mkdtempSync(join(tmpdir(), "staged-scan-"));
  const { git, scan } = fixture(cwd);
  try {
    installHook(cwd);
    git("init", "-q");
    const file = join(cwd, "example.txt");
    const marker = ["gh", "p_", randomBytes(bytes).toString("hex")].join("");
    writeFileSync(file, `sample=${marker}\n`);
    git("add", ".");
    for (const key of ["color.ui", "color.diff"]) {
      git("config", key, "always");
      const output = scan(1);
      assert.ok(output.includes("leaks found:") && !output.includes(marker));
      git("config", "--unset", key);
    }
    assert.ok(scan(1, "'color.diff=always'").includes("leaks found:"));
    writeFileSync(file, "public\n");
    git("add", ".");
    scan(0);
    writeFileSync(join(cwd, ".git/info/attributes"), "!neg text\n");
    assert.ok(scan(1).includes("stderr is not empty"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

const PASSWORD_BYTES = 6;
const BODY_BYTES = 64;
const TOKEN_BYTES = 18;
const sample = () => {
  const password = randomBytes(PASSWORD_BYTES).toString("hex");
  const token = ["gh", "p_", randomBytes(TOKEN_BYTES).toString("hex")].join("");
  const body = randomBytes(BODY_BYTES).toString("base64");
  const label = ["PRIVATE", "KEY"].join(" ");
  const text = [
    `curl -u "user:${password}" -H "Authorization: Bearer ${token}"`,
    `login ${password} -----BEGIN ${label}-----`,
    body,
    `-----END ${label}-----`,
  ].join("\n");
  return { text, values: [password, token, body] };
};
function verifySafe(output: string, values: readonly string[]): void {
  for (const value of values) assert.ok(!output.includes(value), "unexpected adjacent value");
  assert.ok(!/\b(?:Finding|Match|Secret):/u.test(output), "unexpected context");
  assert.ok(output.includes("RuleID") && output.includes("private-key"));
  assert.ok(/Line:\s*1\b/u.test(output));
}

test("staged findings expose locations without neighboring credentials", () => {
  const cwd = mkdtempSync(join(tmpdir(), "staged-location-"));
  const { git, scan } = fixture(cwd);
  try {
    installHook(cwd);
    git("init", "-q");
    const { text, values } = sample();
    writeFileSync(join(cwd, "example.txt"), text);
    git("add", ".");
    verifySafe(scan(1), values);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

const scanCommits = (cwd: string, env: NodeJS.ProcessEnv) =>
  spawnSync(
    process.execPath,
    [
      join(root, "tools/checks/secret-scan.ts"),
      "--commits",
      "git",
      ".",
      "--no-banner",
      "--redact",
      "--exit-code",
      "1",
      "--log-opts=origin/main..HEAD",
    ],
    { cwd, env: { ...env, GIT_CONFIG_PARAMETERS: "'color.diff=always'" }, encoding: "utf8" },
  );

test("commits mode rejects a colored outgoing finding and accepts a clean range", () => {
  const cwd = mkdtempSync(join(tmpdir(), "commit-scan-"));
  const { git, env } = fixture(cwd);
  const run = () => scanCommits(cwd, env);
  try {
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "test@example.invalid");
    git("commit", "--allow-empty", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("commit", "--allow-empty", "-m", "clean");
    assert.equal(run().status, 0);
    const { text, values } = sample();
    writeFileSync(join(cwd, "example.txt"), text);
    git("add", ".");
    git("commit", "-m", "fixture");
    const result = run();
    assert.equal(result.status, 1);
    const output = result.stdout + result.stderr;
    assert.ok(output.includes("leaks found:"));
    for (const value of values) assert.ok(!output.includes(value));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

function installHook(cwd: string): void {
  mkdirSync(join(cwd, "tools/checks"), { recursive: true });
  for (const file of ["lefthook.yml", "tools/checks/staged-scan.ts"])
    copyFileSync(join(root, file), join(cwd, file));
}
