// Smoke test of the BUILT CLI (dist bin path, workspace `default` exports,
// viewer/dashboard copies) — unit tests resolve the `source` condition and
// never execute it. Needs `pnpm build` and gitleaks on PATH.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The default entry resolves against this file, not the caller's cwd: from
// another directory the smoke test silently checked nothing.
const defaultCli = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../apps/cli/dist/apps/cli/src/cli.js",
);
const cli = resolve(process.argv[2] ?? defaultCli);
const root = mkdtempSync(join(tmpdir(), "cli-smoke-"));
try {
  const options = {
    cwd: root,
    env: {
      ...process.env,
      HOME: root,
      TMPDIR: root,
      CODESCAN_HISTORY_PATH: join(root, "history.db"),
    },
    stdio: "inherit" as const,
    timeout: 60_000,
  };
  const run = (expectedExit: number, ...args: [string, ...string[]]) => {
    const child = spawnSync(process.execPath, [cli, ...args], options);
    assert.ifError(child.error);
    assert.equal(child.status, expectedExit, `CLI ${args[0]} exit code`);
  };

  run(0, "--help");
  run(0, "--version");
  // A packed CLI serves these copies; without them `ui` answers 503.
  for (const asset of ["dashboard/index.html", "viewer/index.html"]) {
    const path = resolve(dirname(cli), "../../..", asset);
    assert.ok(existsSync(path), `smoke failed: ${path} missing`);
  }

  const repo = join(root, "repo");
  mkdirSync(repo);
  writeFileSync(join(repo, "marker.txt"), "proprietary and confidential\n");
  for (const args of [
    ["init", "--quiet"],
    ["add", "marker.txt"],
    [
      "-c",
      "user.name=CLI Smoke",
      "-c",
      "user.email=cli-smoke@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "Add smoke fixture",
    ],
  ]) {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- smoke fixture uses the operator-installed Git with fixed arguments and no shell.
    execFileSync("git", args, {
      ...options,
      cwd: repo,
      env: {
        PATH: process.env.PATH,
        HOME: root,
        TMPDIR: root,
        LANG: process.env.LANG,
        LC_ALL: process.env.LC_ALL,
      },
    });
  }
  for (const [name, flags, expectedExit] of [
    ["default", [], 1],
    ["no-fail", ["--no-fail"], 0],
  ] as const) {
    const out = join(root, name);
    run(
      expectedExit,
      "scan",
      repo,
      "--streams",
      "oss",
      "--no-cache",
      ...flags,
      "--out",
      out,
    );
    if (!existsSync(join(out, "summary.json"))) {
      throw new Error(`smoke failed: ${out}/summary.json was not written`);
    }
    const summary = JSON.parse(
      readFileSync(join(out, "summary.json"), "utf8"),
    ) as {
      exitReason: unknown;
      counts?: null | {
        findings: number;
        byKind: { "confidentiality-marker": number };
      };
    } | null;
    if (typeof summary?.counts !== "object" || summary.counts === null) {
      throw new Error("smoke failed: summary.json has no counts object");
    }
    assert.equal(summary.exitReason, "completed");
    assert.ok(summary.counts.findings >= 1);
    assert.ok(summary.counts.byKind["confidentiality-marker"] >= 1);
  }
  // No --streams: only the local stream runs and the CLI says so once.
  const bare = spawnSync(
    process.execPath,
    [cli, "scan", repo, "--no-cache", "--no-fail", "--out", join(root, "bare")],
    { ...options, stdio: "pipe", encoding: "utf8" },
  );
  assert.ifError(bare.error);
  assert.equal(bare.status, 0, "bare scan exit code");
  assert.equal(
    (bare.stderr.match(/external check disabled/g) ?? []).length,
    1,
    "bare scan prints the disabled line exactly once",
  );
  assert.ok(!bare.stdout.includes("external check disabled"));
  console.log("cli smoke ok");
} finally {
  rmSync(root, { recursive: true, force: true });
}
