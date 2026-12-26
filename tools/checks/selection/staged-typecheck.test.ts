import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

import { expect, test } from "vitest";

import { runGit } from "../git-context.ts";

const manifest = JSON.parse(
  readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
) as {
  readonly scripts: Readonly<Record<string, string>>;
};

const STAGED_TYPECHECK = manifest.scripts["typecheck:staged"];
const EXPECTED_COMMAND =
  'pnpm -r --filter "...[HEAD]" --filter "!code-scanner" --if-present --no-sort --workspace-concurrency=2 run typecheck';

const PROBE = [
  'import { appendFileSync } from "node:fs";',
  'import { basename } from "node:path";',
  "const name = basename(process.cwd());",
  'const log = new URL("./events.log", import.meta.url);',
  'appendFileSync(log, "start:" + name + "\\n");',
  // Simulate work so concurrently scheduled probes can overlap.
  "await new Promise((resolve) => setTimeout(resolve, 100));",
  'appendFileSync(log, "end:" + name + "\\n");',
  "if (process.env.PROBE_FAILURE === name) process.exitCode = 7;",
].join("\n");

const git = (root: string, args: readonly string[]): void => {
  const result = runGit(root, args);
  expect(result.ok, result.stderr).toBe(true);
};

const writePackage = (root: string, name: string, dependency?: string): void => {
  const folder = join(root, "packages", name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({
      name: `@fixture/${name}`,
      scripts: { typecheck: "node ../../probe.mjs" },
      dependencies: dependency === undefined ? {} : { [`@fixture/${dependency}`]: "workspace:*" },
    }),
  );
  writeFileSync(join(folder, "index.ts"), "export const value = 1;\n");
};

const prepareWorkspace = (root: string): void => {
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "code-scanner",
      scripts: { "typecheck:staged": STAGED_TYPECHECK, typecheck: "node -e 'process.exit(99)'" },
    }),
  );
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
  writeFileSync(join(root, "probe.mjs"), PROBE);
  writePackage(root, "core");
  writePackage(root, "report", "core");
  writePackage(root, "cli", "report");
  writePackage(root, "unrelated");
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["add", "-A"]);
  git(root, [
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "base",
  ]);
  writeFileSync(join(root, "packages/core/index.ts"), "export const value = 2;\n");
  git(root, ["add", "packages/core/index.ts"]);
};

// A repository test run is launched by pnpm; use its actual executable.
const packageManager = (): string => {
  const binary = process.env.npm_execpath;
  if (binary === undefined || !isAbsolute(binary)) {
    throw new Error("Run the staged typecheck regression through pnpm.");
  }
  return binary;
};

const runWorkspace = (failure = "") => {
  const root = mkdtempSync(join(tmpdir(), "staged-typecheck-"));
  try {
    prepareWorkspace(root);
    const result = spawnSync(packageManager(), ["run", "typecheck:staged"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PROBE_FAILURE: failure },
      timeout: 30_000,
    });
    const log = join(root, "events.log");
    const events = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return { result, events };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const peakConcurrency = (events: readonly string[]): number => {
  const active = new Set<string>();
  let peak = 0;
  events.forEach((event) => {
    const [kind, name = ""] = event.split(":");
    if (kind === "start") active.add(name);
    else active.delete(name);
    peak = Math.max(peak, active.size);
  });
  return peak;
};

test("staged package typechecks keep the selectors and bound concurrency", () => {
  expect(STAGED_TYPECHECK).toBe(EXPECTED_COMMAND);
});

test("the staged script runs the changed package and every dependent once", () => {
  const { result, events } = runWorkspace();
  expect(result.status, result.stderr).toBe(0);
  expect(events.toSorted()).toEqual([
    "end:cli",
    "end:core",
    "end:report",
    "start:cli",
    "start:core",
    "start:report",
  ]);
  expect(peakConcurrency(events)).toBeLessThanOrEqual(2);
});

test("the staged script still fails when a selected package fails", () => {
  const { result, events } = runWorkspace("core");
  expect(result.status, result.stderr).toBe(1);
  expect(events).toContain("end:core");
});
