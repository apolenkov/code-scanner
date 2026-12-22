// Folder-size and test-naming gate for the TypeScript source tree.
// Run via `pnpm structure` (also part of `pnpm lint`).
import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_ROOTS = ["apps", "packages", "tools", "eslint-config"] as const;
const IGNORED_DIRS = new Set(["node_modules", "dist", "coverage", "test-results"]);
const MAX_FILES_PER_FOLDER = 12;
const TYPESCRIPT_FILE = /\.tsx?$/;
const TEST_FILE = /\.(test|spec)\.tsx?$/;
const VALID_TEST_FILE = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)+test\.tsx?$/;

interface FolderFiles {
  readonly path: string;
  readonly files: readonly string[];
}

const toPosix = (path: string): string => path.replaceAll("\\", "/");

const isTypeScript = (name: string): boolean => TYPESCRIPT_FILE.test(name);

const listFolder = (path: string): readonly FolderFiles[] => {
  const entries = readdirSync(path, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const children = entries
    .filter((entry) => entry.isDirectory() && !IGNORED_DIRS.has(entry.name))
    .flatMap((entry) => listFolder(join(path, entry.name)));
  return [{ path, files }, ...children];
};

const folderViolations = (folder: FolderFiles, root: string): readonly string[] => {
  const tsFiles = folder.files.filter(isTypeScript);
  if (tsFiles.length <= MAX_FILES_PER_FOLDER) return [];
  const folderPath = toPosix(relative(root, folder.path));
  return [
    `${folderPath}: ${String(tsFiles.length)} TypeScript files directly in one folder ` +
      `(max ${String(MAX_FILES_PER_FOLDER)})`,
  ];
};

const testNameViolations = (folder: FolderFiles, root: string): readonly string[] =>
  folder.files
    .filter((name) => TEST_FILE.test(name) && !VALID_TEST_FILE.test(name))
    .map((name) => {
      const filePath = toPosix(relative(root, join(folder.path, name)));
      return `${filePath}: tests are named <kebab-name>.test.ts or <kebab-name>.test.tsx`;
    });

const scan = (root: string): readonly FolderFiles[] =>
  SOURCE_ROOTS.map((name) => join(root, name))
    .filter(existsSync)
    .flatMap(listFolder);

export const checkStructure = (root = "."): readonly string[] => {
  const folders = scan(root);
  return folders
    .flatMap((folder) => [...folderViolations(folder, root), ...testNameViolations(folder, root)])
    .toSorted((left, right) => left.localeCompare(right, "en"));
};

export const main = (root = "."): number => {
  const violations = checkStructure(root);
  violations.forEach((violation) => {
    console.error(`structure: ${violation}`);
  });
  if (violations.length > 0) return 1;
  const folders = scan(root);
  console.log(
    `structure-check: ok (${String(folders.length)} folders, at most ${String(MAX_FILES_PER_FOLDER)} TypeScript files each)`,
  );
  return 0;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = main();
  if (code !== 0) process.exit(code);
}
