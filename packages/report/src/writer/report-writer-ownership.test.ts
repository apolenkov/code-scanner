import type * as fsPromises from "node:fs/promises";
import { chmod, lstat, mkdir, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { makeSummary, PI_DISABLED, tempDir } from "./report-writer.fixture.js";
import { REPORT_JSON_MARKER, writeReport } from "./report-writer.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>();
  return { ...actual, mkdir: vi.fn(actual.mkdir) };
});

const actualFs = await vi.importActual<typeof fsPromises>("node:fs/promises");
afterEach(() => vi.mocked(mkdir).mockImplementation(actualFs.mkdir));

const payload = (target: string) => ({
  findings: [],
  files: [],
  summary: { ...makeSummary(), target },
  htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
  target,
  pi: PI_DISABLED,
});

const contents = async (dir: string) =>
  Promise.all(
    (await readdir(dir)).toSorted().map(async (name) => [name, await readFile(join(dir, name))]),
  );

const foreignCases = [
  { name: "HTML only", files: ["index.html"] },
  { name: "summary only", files: ["summary.json"] },
  { name: "both", files: ["index.html", "summary.json"] },
  { name: "foreign schema", files: ["index.html", "findings.json"] },
] as const;

it.each(foreignCases)(
  "does not overwrite foreign $name or chmod the directory",
  async ({ files }) => {
    const dir = await tempDir();
    await chmod(dir, 0o755);
    await Promise.all(
      files.map((name) =>
        writeFile(
          join(dir, name),
          name === "findings.json"
            ? JSON.stringify({ schemaVersion: 2, findings: [], files: [] })
            : `USER-OWNED:${name}`,
        ),
      ),
    );
    const before = await contents(dir);
    const result = writeReport(dir, payload("/new"));
    await expect(result).rejects.toThrow("not a code-scanner report");
    expect(await contents(dir)).toEqual(before);
    expect((await stat(dir)).mode & 0o777).toBe(0o755);
  },
);

it("allows a previous valid report and keeps unrelated bytes", async () => {
  const dir = await tempDir();
  await writeReport(dir, payload("/old"));
  await writeFile(join(dir, "notes.txt"), "USER NOTES");
  await writeReport(dir, payload("/new"));
  expect(await readFile(join(dir, "summary.json"), "utf8")).toContain('"/new"');
  expect(await readFile(join(dir, "notes.txt"), "utf8")).toBe("USER NOTES");
});

it("does not trust a report marker that links to another directory", async () => {
  const owner = await tempDir();
  await writeReport(owner, payload("/old"));
  const marker = join(owner, "findings.json");
  const before = await readFile(marker);
  const dir = await tempDir();
  await chmod(dir, 0o755);
  await symlink(marker, join(dir, "findings.json"));
  await writeFile(join(dir, "index.html"), "USER HTML");
  await expect(writeReport(dir, payload("/new"))).rejects.toThrow("not a code-scanner report");
  expect(await readFile(marker)).toEqual(before);
  expect((await lstat(join(dir, "findings.json"))).isSymbolicLink()).toBe(true);
  expect(await readFile(join(dir, "index.html"), "utf8")).toBe("USER HTML");
  expect((await readdir(dir)).toSorted()).toEqual(["findings.json", "index.html"]);
  expect((await stat(dir)).mode & 0o777).toBe(0o755);
});

it("rechecks for a foreign artifact that appears between validation and mkdir", async () => {
  const dir = await tempDir();
  await chmod(dir, 0o755);
  vi.mocked(mkdir).mockImplementationOnce(async (path, options) => {
    const created = await actualFs.mkdir(path, options);
    await writeFile(join(dir, "index.html"), "LATE USER FILE");
    return created;
  });
  await expect(writeReport(dir, payload("/new"))).rejects.toThrow("not a code-scanner report");
  expect(await readFile(join(dir, "index.html"), "utf8")).toBe("LATE USER FILE");
  expect(await readdir(dir)).toEqual(["index.html"]);
  expect((await stat(dir)).mode & 0o777).toBe(0o755);
});
