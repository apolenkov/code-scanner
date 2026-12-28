import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import {
  cleanupFixtures,
  makeRepo,
  REAL_SCAN_TIMEOUT_MS,
  scan,
  TWO,
} from "../test-utils/scan/scan-baseline.fixture.js";

afterEach(cleanupFixtures);

const existingBaseline = async (): Promise<Buffer> => {
  const fixture = await makeRepo(TWO);
  const path = join(fixture.root, "base.json");
  expect((await scan(fixture, { writeBaselinePath: path })).code).toBe(1);
  return readFile(path);
};

const incompleteCases = [
  ["partially checked", { "a.txt": TWO["a.txt"], "b.txt": "fail-now\n" }],
  ["all checks failed", { "a.txt": "fail-now\n" }],
  ["skipped file", { "a.txt": "ordinary\n", "b.txt": "\0" }],
  ["no tracked files", {}],
] as const;

it.each(incompleteCases)(
  "preserves the previous baseline when %s",
  async (_name, files) => {
    const before = await existingBaseline();
    const fixture = await makeRepo(files);
    const base = join(fixture.root, "base.json");
    await writeFile(base, before);
    const first = await scan(fixture, { baselinePath: base, writeBaselinePath: base });
    expect(await readFile(base)).toEqual(before);
    expect(first.err).toContain("baseline not written");
    expect(first.code).toBe(2);
  },
  REAL_SCAN_TIMEOUT_MS,
);

it.each(incompleteCases)(
  "refuses a new baseline even with permissive exit flags when %s",
  async (_name, files) => {
    const fixture = await makeRepo(files);
    const fresh = join(fixture.root, "fresh.json");
    const second = await scan(fixture, {
      writeBaselinePath: fresh,
      flags: {
        out: join(fixture.root, "second-report"),
        noCache: true,
        streams: ["oss"],
        allowCheckErrors: true,
        noFail: true,
      },
    });
    await expect(stat(fresh)).rejects.toMatchObject({ code: "ENOENT" });
    expect(second.err).toContain("baseline not written");
    expect(second.code).toBe(2);
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "writes an empty baseline after every selected file was successfully checked",
  async () => {
    const before = await existingBaseline();
    const fixture = await makeRepo({ "a.txt": "ordinary\n", "b.txt": "another file\n" });
    const path = join(fixture.root, "base.json");
    await writeFile(path, before);
    const result = await scan(fixture, { writeBaselinePath: path });
    expect(result.code).toBe(0);
    const baseline: unknown = JSON.parse(await readFile(path, "utf8"));
    expect(baseline).toEqual({ version: 2, keys: [] });
  },
  REAL_SCAN_TIMEOUT_MS,
);

it("still produces an ordinary report for an empty repository without a baseline write", async () => {
  const fixture = await makeRepo({});
  const result = await scan(fixture);
  expect(result.code).toBe(0);
  expect(result.err).not.toContain("baseline not written");
  const report: unknown = JSON.parse(await readFile(join(result.outDir, "findings.json"), "utf8"));
  expect(report).toMatchObject({ findings: [], files: [] });
});
