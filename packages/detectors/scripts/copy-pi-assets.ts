import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const copyPiAssets = (packageRoot: string, outputRoot: string): void => {
  mkdirSync(outputRoot, { recursive: true });
  cpSync(join(packageRoot, "pi-profile"), join(outputRoot, "pi-profile"), {
    recursive: true,
  });

  const skillOutputDir = join(outputRoot, "src/pi");
  mkdirSync(skillOutputDir, { recursive: true });
  for (const skillFile of [
    "code-secret-scan.md",
    "code-secret-scan-batch.md",
  ]) {
    copyFileSync(
      join(packageRoot, "src/pi", skillFile),
      join(skillOutputDir, skillFile),
    );
  }
};

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] !== undefined && resolve(process.argv[1]) === scriptPath) {
  const packageRoot = join(dirname(scriptPath), "../../../..");
  const outputRoot = join(packageRoot, "dist/packages/detectors");
  copyPiAssets(packageRoot, outputRoot);
}
