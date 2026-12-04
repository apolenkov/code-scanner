import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { copyPiAssets } from "./copy-pi-assets.js";

let scratchDir: string | undefined;

afterEach(() => {
  if (scratchDir !== undefined) {
    rmSync(scratchDir, { recursive: true, force: true });
    scratchDir = undefined;
  }
});

describe("copyPiAssets", () => {
  it("copies the profile and the Pi skill to their runtime layout", () => {
    scratchDir = mkdtempSync(join(tmpdir(), "corp-pi-assets-test-"));
    const packageRoot = join(scratchDir, "package");
    const outputRoot = join(scratchDir, "dist/packages/detectors");
    const sourcePiDir = join(packageRoot, "src/pi");
    mkdirSync(join(packageRoot, "pi-profile"), { recursive: true });
    mkdirSync(sourcePiDir, { recursive: true });
    writeFileSync(join(packageRoot, "pi-profile/settings.json"), "{}\n");
    writeFileSync(join(sourcePiDir, "code-secret-scan.md"), "scan skill\n");
    writeFileSync(
      join(sourcePiDir, "code-secret-scan-batch.md"),
      "batch skill\n",
    );

    copyPiAssets(packageRoot, outputRoot);

    const runtimePiDir = join(outputRoot, "src/pi");
    const scanSkill = join(runtimePiDir, "code-secret-scan.md");
    expect(readFileSync(scanSkill, "utf8")).toBe("scan skill\n");
    expect(
      readFileSync(join(runtimePiDir, "code-secret-scan-batch.md"), "utf8"),
    ).toBe("batch skill\n");
    expect(existsSync(join(runtimePiDir, "corp-secret-triage.md"))).toBe(false);
    expect(
      readFileSync(join(outputRoot, "pi-profile/settings.json"), "utf8"),
    ).toBe("{}\n");
  });
});
