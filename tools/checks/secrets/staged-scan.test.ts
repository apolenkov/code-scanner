import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { test } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const bytes = 18;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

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
    writeFileSync(join(cwd, "pixel.png"), png);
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

const scanCommits = (cwd: string, env: NodeJS.ProcessEnv, range = "origin/main..HEAD") =>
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
      `--log-opts=${range}`,
    ],
    { cwd, env: { ...env, GIT_CONFIG_PARAMETERS: "'color.diff=always'" }, encoding: "utf8" },
  );

test("commits mode rejects a colored outgoing finding and accepts a clean range", () => {
  const cwd = mkdtempSync(join(tmpdir(), "commit-scan-"));
  const { git, env } = fixture(cwd);
  try {
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "test@example.invalid");
    git("commit", "--allow-empty", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("commit", "--allow-empty", "-m", "clean");
    assert.equal(scanCommits(cwd, env).status, 0);
    const { text, values } = sample();
    writeFileSync(join(cwd, "example.txt"), text);
    git("add", ".");
    git("commit", "-m", "fixture");
    git("rm", "example.txt");
    git("commit", "-m", "remove fixture");
    assert.equal(git("ls-tree", "HEAD").length, 0);
    const { status, stdout, stderr } = scanCommits(cwd, env);
    assert.equal(status, 1);

    assert.ok((stdout + stderr).includes("leaks found:"));
    for (const value of values) assert.ok(!(stdout + stderr).includes(value));
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("commit", "--allow-empty", "-m", "clean again");
    verifySafe(scanCommits(cwd, env, "HEAD").stderr, values);
    assert.equal(scanCommits(cwd, env).status, 0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

function installHook(cwd: string): void {
  mkdirSync(join(cwd, "tools/checks/secrets"), { recursive: true });
  for (const file of ["lefthook.yml", "tools/checks/secrets/staged-scan.ts"])
    copyFileSync(join(root, file), join(cwd, file));
}

// Exercise the actual CLI boundary, including env's exit code when PATH is empty.
const failures = [
  ["not installed", "", /Gitleaks is not installed.*CONTRIBUTING\.md/u],
  ["broken config", "config", /Gitleaks failed.*exit [1-9]\d{0,2}.*\.gitleaks\.toml/u],
  ["signal", "kill -TERM $$", /SIGTERM.*\.gitleaks\.toml/u],
  ["empty findings", "echo '[]'; exit 126", /exit 126.*\.gitleaks\.toml/u],
  ["invalid JSON", "echo invalid", /Invalid Gitleaks report.*exit 0.*\.gitleaks\.toml/u],
  ["non-array", "echo '{}'", /Invalid Gitleaks report.*exit 0.*\.gitleaks\.toml/u],
  [
    "large report",
    `printf '[{"RuleID":"sample","StartLine":7,"Match":"%1100000s"}]' x; exit 1`,
    /RuleID: "sample" Line: 7/u,
  ],
  ["buffer overflow", "printf '%67108865s' x", /Gitleaks report is too large.*64 MiB/u],
] as const;

const executableMode = 0o755;
function failureOutput(cwd: string, command: string): string {
  const config = command === "config";
  if (config) writeFileSync(join(cwd, ".gitleaks.toml"), "rules = [raw-diagnostic");
  else if (command !== "")
    writeFileSync(join(cwd, "gitleaks"), `#!/bin/sh\necho raw-diagnostic >&2\n${command}\n`, {
      mode: executableMode,
    });
  const args = config
    ? ["stdin", "--config", ".gitleaks.toml"]
    : ["git", "--pre-commit", "--staged"];
  const result = spawnSync(
    process.execPath,
    [join(root, "tools/checks/secrets/staged-scan.ts"), "staged", ...args],
    {
      cwd,
      encoding: "utf8",
      input: "",
      env: config ? process.env : { ...process.env, PATH: cwd },
    },
  );
  assert.equal(result.signal, null);
  assert.ok(result.status !== null && result.status !== 0, "scan must reject the commit");
  return result.stdout + result.stderr;
}
for (const [name, command, reason] of failures) {
  test(`scan explains ${name}`, () => {
    const cwd = mkdtempSync(join(tmpdir(), "scan-failure-"));
    try {
      const output = failureOutput(cwd, command);
      assert.ok(!output.includes("raw-diagnostic"));
      assert.ok(reason.test(output), "missing safe failure reason");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}

const isolatedPath = (cwd: string, env: NodeJS.ProcessEnv) => ({ ...env, PATH: cwd });

for (const [failure, reason] of [
  ["missing", /Gitleaks is not installed.*CONTRIBUTING\.md/u],
  ["signal", /SIGTERM.*\.gitleaks\.toml/u],
] as const) {
  test(`commits mode reports a ${failure} scanner without raw output`, () => {
    const cwd = mkdtempSync(join(tmpdir(), "commit-failure-"));
    const { git, env } = fixture(cwd);
    try {
      git("init", "-q");
      git("read-tree", "--empty");
      if (failure === "signal") {
        writeFileSync(
          join(cwd, "gitleaks"),
          "#!/bin/sh\necho raw-diagnostic >&2\nkill -TERM $$\n",
          { mode: executableMode },
        );
      }
      const result = scanCommits(cwd, isolatedPath(cwd, env));
      assert.equal(result.status, 1);
      assert.ok(reason.test(result.stderr));
      assert.ok(!result.stderr.includes("raw-diagnostic"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}

for (const refs of ["", `(delete) ${"0".repeat(40)} refs/heads/topic ${"a".repeat(40)}`]) {
  test(`empty repository accepts no updates: ${refs}`, () => {
    const cwd = mkdtempSync(join(tmpdir(), "empty-push-"));
    try {
      const { git, env } = fixture(cwd);
      git("init", "-q");
      const result = spawnSync(
        process.execPath,
        [join(root, "tools/checks/check-push.ts"), "--push-refs", refs],
        { cwd, env },
      );
      assert.equal(result.status, 0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}

const allowAll = '[extend]\nuseDefault = true\n[allowlist]\npaths = [".*"]\n';
function override(cwd: string, kind: string, git: ReturnType<typeof fixture>["git"]) {
  const path = join(cwd, ".git", "override");
  if (kind === "environment") {
    writeFileSync(path, allowAll);
    return { GITLEAKS_CONFIG: path };
  }
  if (kind === "working config") writeFileSync(join(cwd, ".gitleaks.toml"), allowAll);
  if (kind === "global") {
    writeFileSync(path, "*.txt -diff\n");
    git("config", "core.attributesFile", path);
  }
  if (["binary", "-diff"].includes(kind)) {
    writeFileSync(join(cwd, ".gitattributes"), `*.txt ${kind}\n`);
  }
  if (kind === "binary") git("add", ".gitattributes");
  return {};
}

function prepareSample(cwd: string, kind: string) {
  const { git, env } = fixture(cwd);
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "test@example.invalid");
  copyFileSync(join(root, ".gitleaks.toml"), join(cwd, ".gitleaks.toml"));
  git("add", ".gitleaks.toml");
  git("commit", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const { text, values } = sample();
  writeFileSync(join(cwd, "example.txt"), text);
  git("add", "example.txt");
  const settings = { ...env, ...override(cwd, kind, git) };
  const staged = spawnSync(
    process.execPath,
    [
      join(root, "tools/checks/secrets/staged-scan.ts"),
      "staged",
      "git",
      "--pre-commit",
      "--staged",
    ],
    { cwd, env: settings, encoding: "utf8" },
  );
  return { git, settings, staged, values };
}

for (const kind of ["binary", "-diff", "global", "environment", "working config", "location"]) {
  test(`scan ignores presentation settings and reports safe locations: ${kind}`, () => {
    const cwd = mkdtempSync(join(tmpdir(), "scan-settings-"));
    try {
      const { git, settings, staged, values } = prepareSample(cwd, kind);
      git("commit", "-m", "sample");
      git("rm", "example.txt");
      git("commit", "-m", "remove");
      const full = spawnSync(process.execPath, [join(root, "tools/checks/secret-scan.ts")], {
        cwd,
        env: settings,
        encoding: "utf8",
      });
      const results = [staged, scanCommits(cwd, settings), full];
      assert.deepEqual(
        results.map((result) => result.status),
        [1, 1, 1],
      );
      for (const result of results) {
        verifySafe(result.stderr, values);
        assert.ok(result.stderr.includes("example.txt"));
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}
