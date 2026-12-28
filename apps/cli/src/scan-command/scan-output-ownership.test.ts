import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { setField } from "../test-utils/scan/mutable-fixture.js";
import {
  cleanupFixtures,
  git,
  ioOf,
  makeRepo,
  REAL_SCAN_TIMEOUT_MS,
  setHistoryPath,
} from "../test-utils/scan/scan-command.fixture.js";
import { detectorControls, preflightGate } from "../test-utils/scan/scan-command-mocks.fixture.js";
import { main } from "../test-utils/scan/scan-command-runtime.fixture.js";

afterEach(cleanupFixtures);

const snapshot = async (dir: string) =>
  Promise.all(
    (await readdir(dir)).toSorted().map(async (name) => [name, await readFile(join(dir, name))]),
  );

const outputFixture = async () => {
  const { root, repo } = await makeRepo();
  setHistoryPath(repo);
  setField(preflightGate, "bypass", true);
  const out = join(root, "report");
  await mkdir(out);
  await chmod(out, 0o755);
  return { repo, out };
};

const scan = (repo: string, out: string, io = ioOf()) =>
  main(["scan", repo, "--out", out, "--streams", "oss", "--no-cache"], io);

const foreignCases = [
  { name: "HTML only", files: ["index.html"] },
  { name: "summary only", files: ["summary.json"] },
  { name: "both", files: ["index.html", "summary.json"] },
  { name: "invalid marker", files: ["summary.json", "findings.json"] },
  { name: "history only", files: ["findings.db"] },
] as const;

it.each(foreignCases)(
  "refuses --out with foreign $name before any report writes",
  async ({ files }) => {
    const { repo, out } = await outputFixture();
    await Promise.all(files.map((name) => writeFile(join(out, name), `USER-OWNED:${name}\n`)));
    const before = await snapshot(out);
    const io = ioOf();
    const code = await scan(repo, out, io);
    expect(await snapshot(out)).toEqual(before);
    expect((await stat(out)).mode & 0o777).toBe(0o755);
    expect(code).toBe(2);
    expect(detectorControls.calls).toHaveLength(0);
    expect(io.stderr.join("")).toContain("not a code-scanner report");
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "reruns in an existing scanner report without touching unrelated files",
  async () => {
    const { repo, out } = await outputFixture();
    const firstIo = ioOf();
    expect(await scan(repo, out, firstIo), firstIo.stderr.join("")).toBe(1);
    const before = await readFile(join(out, "findings.json"));
    await writeFile(join(out, "notes.txt"), "USER NOTES");
    await writeFile(join(repo, "additional.txt"), "another tracked file\n");
    git(repo, ["add", "additional.txt"]);
    expect(await scan(repo, out)).toBe(1);
    const after = await readFile(join(out, "findings.json"), "utf8");
    expect(after).not.toEqual(before.toString("utf8"));
    expect(after).toContain("additional.txt");
    expect(await readFile(join(out, "notes.txt"), "utf8")).toBe("USER NOTES");
    expect((await stat(out)).mode & 0o777).toBe(0o700);
  },
  REAL_SCAN_TIMEOUT_MS,
);
