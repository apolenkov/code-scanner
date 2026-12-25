import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { runGitleaksScan } from "../gitleaks/gitleaks.adapter.js";
import { resolveGitleaksBinary } from "../gitleaks-run/gitleaks-binary.js";

// Real-binary check: the audited repo authors its own .gitleaksignore and
// `gitleaks:allow` comments — neither may hide findings from the scan.
const gitleaksBin = resolveGitleaksBinary();

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-suppress-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const write = (root: string, path: string, content: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

// Synthetic AWS-key-shaped strings (not real credentials).
const KEY_A = 'aws_key = "AKIAIOSFODNN7EXAMPL3"\n';
// The inline marker is test data: built from parts, so the scan of this repository keeps the line.
const KEY_B = `aws_key = "${["AKIA", "IOSFODNN7EXAMPL4"].join("")}" # ${["gitleaks", "allow"].join(":")}\n`;

describe("gitleaks suppression by the scanned repo", () => {
  it("ignores a tracked .gitleaksignore and inline gitleaks:allow", async () => {
    const repo = makeTmp();
    write(repo, "a.cfg", KEY_A);
    write(repo, "b.cfg", KEY_B);
    // Every fingerprint spelling gitleaks could accept for a.cfg.
    write(repo, ".gitleaksignore", "a.cfg:aws-access-token:1\nrepo/a.cfg:aws-access-token:1\n");
    const result = await runGitleaksScan({
      repoRoot: repo,
      ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
      configToml: "[extend]\nuseDefault = true\n",
      trackedPaths: new Set(["a.cfg", "b.cfg", ".gitleaksignore"]),
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.byFile.keys()].toSorted((a, b) => a.localeCompare(b))).toEqual([
      "a.cfg",
      "b.cfg",
    ]);
  }, 60_000);
});
