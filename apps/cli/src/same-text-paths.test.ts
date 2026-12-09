// Files with the same text are checked once, and gitleaks does not read some
// names at all (javascript.json: a name the scanner does not rename yet, unlike
// package-lock.json). The result must not depend on which name
// comes first or which run filled the cache. Real runs, real binary only.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Io } from "./io.js";
import { main } from "./main.js";

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

const hasGitleaks = ((): boolean => {
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- the scanner resolves gitleaks via PATH too
    execFileSync("gitleaks", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** One text per test: the suite shares one cache, next to the history. */
const keyLine = (tail: string): string =>
  `aws_access_key_id = "${["AKIA", tail].join("")}"\n`;

const roots: string[] = [];
let dataDir = "";
beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "cli-same-text-data-"));
  roots.push(dataDir);
});
afterAll(async () => {
  for (const dir of roots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** Scans a fresh repository holding `text` under every name. */
const scan = async (
  names: readonly string[],
  text: string,
): Promise<{
  readonly code: number;
  readonly paths: readonly (readonly string[])[];
}> => {
  const root = await mkdtemp(join(tmpdir(), "cli-same-text-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo);
  for (const name of names) {
    await writeFile(join(repo, name), text, "utf8");
  }
  for (const args of [
    ["init", "-q"],
    ["add", "-f", "."],
  ]) {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- test fixture setup: git resolves via PATH like in production
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  }
  const out = join(root, "out");
  const errors: string[] = [];
  const io: Io = {
    out: () => undefined,
    err: (chunk) => errors.push(chunk),
    env: {
      PATH: process.env.PATH,
      CODESCAN_HISTORY_PATH: join(dataDir, "history.db"),
    },
    isTty: false,
  };
  const code = await main(["scan", repo, "--out", out], io);
  if (code === 2) throw new Error(errors.join(""));
  const report = JSON.parse(
    await readFile(join(out, "findings.json"), "utf8"),
  ) as { readonly findings: readonly { readonly paths: string[] }[] };
  return { code, paths: report.findings.map((finding) => finding.paths) };
};

describe.runIf(hasGitleaks)("same text under a name gitleaks skips", () => {
  const skipped = "javascript.json";
  const read = "zeta.json";

  it("finds the secret in one run when the skipped name comes first", async () => {
    const result = await scan([skipped, read], keyLine("Q7XJ2MZP5TWN4HVB"));
    expect(result).toEqual({ code: 1, paths: [[skipped, read]] });
  });

  it("does not reuse the clean result of the skipped name for another name", async () => {
    const text = keyLine("M4KD7QWZ2XNB5RTA");
    expect(await scan([skipped], text)).toEqual({ code: 0, paths: [] });
    expect(await scan([read], text)).toEqual({ code: 1, paths: [[read]] });
  });

  it("checks again when a copy joins the skipped name", async () => {
    const text = keyLine("T3PV6HZQ2MWJ7KXC");
    expect(await scan([skipped], text)).toEqual({ code: 0, paths: [] });
    expect(await scan([skipped, read], text)).toEqual({
      code: 1,
      paths: [[skipped, read]],
    });
  });
});
