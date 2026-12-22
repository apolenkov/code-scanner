// Demo fixture templates and before/after corpus helpers.
/// <reference types="node" />

// Demo fixture plumbing: examples/demo-repo holds the 26-file "before"
// corpus, examples/demo-fixes holds the sparse "after" overlay — only the
// paths whose content changes. Synthetic values are materialized only in the
// disposable demo repository.

import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import fixtureValues from "../../../examples/demo-values.json" with { type: "json" };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Absolute path of the "before" corpus. */
export const DEMO_FIXTURE_DIR = join(ROOT, "examples", "demo-repo");

/** Absolute path of the sparse fix overlay (the "after" content). */
export const DEMO_FIXES_DIR = join(ROOT, "examples", "demo-fixes");

/** Person-shaped demo data uses fictional identities with stable field widths. */
export const demoNames = fixtureValues.names.map((parts) =>
  parts
    .slice(0, -1)
    .join(" ")
    .padEnd(Number(parts.at(-1))),
);

/** Copy the fixture templates and fill the synthetic fields in the copy. */
export const materializeDemoFixture = async (destination: string): Promise<void> => {
  const replacements = {
    ...Object.fromEntries(demoNames.map((name, i) => [`@@DEMO_NAME_${String(i + 1)}@@`, name])),
    "@@DEMO_GITHUB_TOKEN@@": `ghp_${fixtureValues.githubProbe}`,
  };
  await cp(DEMO_FIXTURE_DIR, destination, { recursive: true });
  await Promise.all(
    fixtureValues.files.map(async (path) => {
      const target = join(destination, path);
      const template = await readFile(target, "utf8");
      const filled = Object.entries(replacements).reduce(
        (text, [marker, value]) => text.replaceAll(marker, value),
        template,
      );
      await writeFile(target, filled);
    }),
  );
};

/** Sorted POSIX-relative paths of every file under `dir`, recursively. */
export const listFixturePaths = async (dir: string): Promise<readonly string[]> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(relative(dir, entry.parentPath), entry.name).split(sep).join("/"))
    .sort((a, b) => a.localeCompare(b));
};

/**
 * Applies the planned "after" state: each file under `fixesDir` replaces
 * the same relative path inside `repoDir`. The overlay can only rewrite
 * existing paths — an entry absent from the corpus throws. Byte-for-byte
 * copy keeps application deterministic, line endings included.
 */
export const applyDemoFixes = async (
  repoDir: string,
  fixesDir: string = DEMO_FIXES_DIR,
): Promise<readonly string[]> => {
  const applied = await listFixturePaths(fixesDir);
  const repoPaths = new Set(await listFixturePaths(repoDir));
  await applied.reduce(async (previous, rel) => {
    await previous;
    if (!repoPaths.has(rel)) {
      throw new Error(`demo fix targets a path absent from the corpus: ${rel}`);
    }
    await cp(join(fixesDir, rel), join(repoDir, rel));
  }, Promise.resolve());
  return applied;
};
