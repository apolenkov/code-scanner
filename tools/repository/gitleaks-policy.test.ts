// Tests that the repository Gitleaks configuration ignores only synthetic values.
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  ["packages/core/src/application/fusion-mask/masking.service.test.ts", "const secret ="],
  ["packages/detectors/src/oss/gitleaks-report/gitleaks.suppression.test.ts", "const KEY_A ="],
  ["packages/detectors/src/oss/gitleaks-report/gitleaks.suppression.test.ts", "const KEY_B ="],
] as const;

interface FixtureLocation {
  readonly line: number;
  readonly originalLine: string;
  readonly synthetic: string;
  readonly target: string;
}

const isMissingFileError = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

const copyGitleaksConfig = async (root: string): Promise<void> => {
  try {
    await copyFile(".gitleaks.toml", join(root, ".gitleaks.toml"));
  } catch (error) {
    if (!isMissingFileError(error)) throw error;
  }
};

const locateFixture = async (
  root: string,
  path: string,
  declaration: string,
): Promise<FixtureLocation> => {
  const contents = await readFile(path, "utf8");
  const lines = contents.split("\n");
  const line = lines.findIndex((text) => text.includes(declaration)) + 1;
  const originalLine = lines[line - 1] ?? "";
  const synthetic = /"([^"]+)"/u.exec(originalLine)?.[1];
  if (synthetic === undefined) throw new Error("synthetic fixture value is missing");
  return { line, originalLine, synthetic, target: join(root, path) };
};

const replacementFor = (synthetic: string): string => {
  if (synthetic.startsWith("AKIA")) return ["AKIA", "J7P4D2M9N6Q3R8ST"].join("");
  if (synthetic.startsWith("ghp_")) {
    return ["ghp_", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL3rU6"].join("");
  }
  return ["synthetic", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL"].join("-");
};

const gitFixture = async (root: string, args: readonly string[]): Promise<void> => {
  expect(await run(root, "git", args)).toBe(0);
};

const commitFixture = async (root: string, path: string, index: number): Promise<void> => {
  await gitFixture(root, ["add", path]);
  await gitFixture(root, [
    "-c",
    "user.name=Synthetic",
    "-c",
    "user.email=synthetic@example.test",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    `fixture ${String(index)}`,
  ]);
};

const assertGitleaksMode = async (root: string, index: number, mode: string): Promise<void> => {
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
};

const applyFixtureState = async (input: {
  readonly root: string;
  readonly path: string;
  readonly location: FixtureLocation;
  readonly index: number;
  readonly value: string;
}): Promise<void> => {
  const offset = input.index < 2 ? 0 : 3;
  await writeFile(
    input.location.target,
    `${"\n".repeat(input.location.line - 1 + offset)}${input.location.originalLine.replace(input.location.synthetic, input.value)}\n`,
  );
  await commitFixture(input.root, input.path, input.index);
  await ["dir", "git"].reduce(async (previous, mode) => {
    await previous;
    await assertGitleaksMode(input.root, input.index, mode);
  }, Promise.resolve());
};

describe("repository Gitleaks suppression", { timeout: 30_000 }, () => {
  it.each(fixtures)("allows only the synthetic value in %s:%s", async (path, declaration) => {
    const root = await mkdtemp(join(tmpdir(), "gitleaks-policy-"));
    try {
      await copyGitleaksConfig(root);
      const location = await locateFixture(root, path, declaration);
      await mkdir(dirname(location.target), { recursive: true });
      await gitFixture(root, ["init", "--quiet"]);
      const replacement = replacementFor(location.synthetic);
      await [location.synthetic, replacement, location.synthetic, replacement].reduce(
        async (previous, value, index) => {
          await previous;
          await applyFixtureState({ root, path, location, index, value });
        },
        Promise.resolve(),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
