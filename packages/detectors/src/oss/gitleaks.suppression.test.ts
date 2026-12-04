import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runGitleaksScan } from "./gitleaks.adapter.js";
import { resolveGitleaksBinary } from "./gitleaks-binary.js";

// Real-binary check: the audited repo authors its own .gitleaksignore and
// `gitleaks:allow` comments — neither may hide findings from the scan.
const gitleaksBin = resolveGitleaksBinary();

const roots: string[] = [];
afterEach(() => {
  roots
    .splice(0)
    .forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-suppress-"));
  roots.push(dir);
  return dir;
};

const write = (root: string, path: string, content: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

// Synthetic AWS-key-shaped strings (not real credentials).
const KEY_A = 'aws_key = "AKIAIOSFODNN7EXAMPL3"\n';
const KEY_B = 'aws_key = "AKIAIOSFODNN7EXAMPL4" # gitleaks:allow\n';

describe.runIf(gitleaksBin !== undefined)(
  "gitleaks suppression by the scanned repo",
  () => {
    it("ignores a tracked .gitleaksignore and inline gitleaks:allow", async () => {
      const repo = makeTmp();
      write(repo, "a.cfg", KEY_A);
      write(repo, "b.cfg", KEY_B);
      // Every fingerprint spelling gitleaks could accept for a.cfg.
      write(
        repo,
        ".gitleaksignore",
        "a.cfg:aws-access-token:1\nrepo/a.cfg:aws-access-token:1\n",
      );
      const result = await runGitleaksScan({
        repoRoot: repo,
        ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
        configToml: "[extend]\nuseDefault = true\n",
        trackedPaths: new Set(["a.cfg", "b.cfg", ".gitleaksignore"]),
        tmpDir: makeTmp(),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect([...result.byFile.keys()].toSorted()).toEqual(["a.cfg", "b.cfg"]);
    }, 60_000);
  },
);
