import { spawn } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

const run = async (cwd: string, command: string, args: readonly string[]) => {
  const child = spawn(command, args, {
    cwd,
    stdio: "ignore",
    timeout: 20_000,
    killSignal: "SIGKILL",
  });
  return new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
};

const fixtures = [
  ["apps/cli/src/serve.test.ts", "const TOKEN ="],
  ["packages/core/src/application/masking.service.test.ts", "const secret ="],
  ["packages/detectors/src/oss/gitleaks.suppression.test.ts", "const KEY_A ="],
  ["packages/detectors/src/oss/gitleaks.suppression.test.ts", "const KEY_B ="],
] as const;

describe("repository Gitleaks suppression", { timeout: 30_000 }, () => {
  it.each(fixtures)(
    "allows only the synthetic value in %s:%s",
    async (path, declaration) => {
      const root = await mkdtemp(join(tmpdir(), "gitleaks-policy-"));
      try {
        try {
          await copyFile(".gitleaks.toml", join(root, ".gitleaks.toml"));
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !("code" in error) ||
            error.code !== "ENOENT"
          )
            throw error;
        }
        const contents = await readFile(path, "utf8");
        const lines = contents.split("\n");
        const line = lines.findIndex((text) => text.includes(declaration)) + 1;
        const originalLine = lines[line - 1] ?? "";
        const synthetic = /"([^"]+)"/u.exec(originalLine)?.[1];
        if (synthetic === undefined)
          throw new Error("synthetic fixture value is missing");
        const target = join(root, path);
        await mkdir(dirname(target), { recursive: true });
        expect(await run(root, "git", ["init", "--quiet"])).toBe(0);
        const replacement = synthetic.startsWith("AKIA")
          ? ["AKIA", "J7P4D2M9N6Q3R8ST"].join("")
          : synthetic.startsWith("ghp_")
            ? ["ghp_", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL3rU6"].join("")
            : ["synthetic", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL"].join("-");
        for (const [index, value] of [
          synthetic,
          replacement,
          synthetic,
          replacement,
        ].entries()) {
          const offset = index < 2 ? 0 : 3;
          await writeFile(
            target,
            `${"\n".repeat(line - 1 + offset)}${originalLine.replace(synthetic, value)}\n`,
          );
          expect(await run(root, "git", ["add", path])).toBe(0);
          expect(
            await run(root, "git", [
              "-c",
              "user.name=Synthetic",
              "-c",
              "user.email=synthetic@example.test",
              "-c",
              "commit.gpgsign=false",
              "commit",
              "--quiet",
              "-m",
              `fixture ${index}`,
            ]),
          ).toBe(0);
          for (const mode of ["dir", "git"]) {
            const args = [
              mode,
              ".",
              "--no-banner",
              "--redact",
              "--ignore-gitleaks-allow",
              "--exit-code",
              "1",
              ...(mode === "git" ? ["--log-opts=-1"] : []),
            ];
            expect(
              await run(root, "gitleaks", args),
              `${mode}: ${index % 2 === 0 ? "fixture" : "replacement"}`,
            ).toBe(index % 2);
          }
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
});
