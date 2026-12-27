import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, it } from "vitest";

import { cleanupFixtures, makeRepo } from "../test-utils/scan/scan-command.fixture.js";

afterEach(cleanupFixtures);

const scanArgs = (root: string, repo: string, output: string) => [
  "--import",
  "tsx",
  "--conditions=source",
  fileURLToPath(new URL("../cli.ts", import.meta.url)),
  "scan",
  repo,
  "--streams",
  "oss",
  "--no-cache",
  "--out",
  join(root, output),
  "--domains-file",
  join(root, "domains.txt"),
];
const scan = async (root: string, output: string, closePipe = false) => {
  const child = spawn(process.execPath, scanArgs(root, join(root, "repo"), output), {
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: root,
      CODESCAN_HISTORY_PATH: join(root, "history.db"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.resume();
  if (closePipe)
    child.stdout.once("data", () => {
      child.stdout.destroy();
    });
  else child.stdout.resume();
  await once(child, "close");
  return child.exitCode;
};

it("finishes the report and releases the scan after the reader closes stdout", async () => {
  const { root, repo } = await makeRepo();
  await writeFile(join(root, "domains.txt"), "sample.example\n");
  await writeFile(join(repo, "src/a.ts"), "https://api.sample.example/login\n");
  expect(await scan(root, "first", true)).toBe(2);
  expect(await readFile(join(root, "first", "findings.json"), "utf8")).toContain("internal-domain");
  expect(await scan(root, "again")).toBe(1);
});

it("reports a configured Unicode domain through the scan command", async () => {
  const { root, repo } = await makeRepo();
  await writeFile(join(root, "domains.txt"), "Корп.РФ\n");
  await writeFile(join(repo, "src/a.ts"), "https://портал.корп.рф/login\n");
  expect(await scan(root, "report")).toBe(1);
  expect(await readFile(join(root, "report", "findings.json"), "utf8")).toContain(
    "internal-domain",
  );
});
