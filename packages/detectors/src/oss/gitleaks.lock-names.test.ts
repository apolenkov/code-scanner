// gitleaks skips a file named yarn.lock by name alone, whatever its content:
// the staged copy must carry a text name, and the finding must map back to
// the tracked path. Real binary only.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "./corp-toml.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import { resolveGitleaksBinary } from "./gitleaks-binary.js";

const gitleaksBin = resolveGitleaksBinary();
const KEY_LINE = `aws_access_key_id = "${["AKIA", "Q7XJ2MZP5TWN4HVB"].join("")}"\n`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const scan = async (files: Readonly<Record<string, string | Buffer>>) => {
  const repo = mkdtempSync(join(tmpdir(), "codescan-lock-names-"));
  roots.push(repo);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  const result = await runGitleaksScan({
    repoRoot: repo,
    configToml: buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
    trackedPaths: new Set(Object.keys(files)),
    ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
  });
  if (!result.ok) throw new Error(result.code);
  return (path: string) =>
    (result.byFile.get(path) ?? []).map(({ kind, startLine }) => ({
      kind,
      startLine,
    }));
};

const secretOn = (startLine: number) => ({
  kind: "credential-secret",
  startLine,
});

describe.runIf(gitleaksBin !== undefined)("gitleaks over yarn.lock", () => {
  it("reads a root and a nested lock file, reporting the tracked paths", async () => {
    const found = await scan({
      "yarn.lock": KEY_LINE,
      "sub/yarn.lock": KEY_LINE,
    });
    for (const path of ["yarn.lock", "sub/yarn.lock"]) {
      expect(found(path)).toEqual([secretOn(1)]);
      expect(found(`${path}.codescan.txt`)).toEqual([]);
    }
  });
});
