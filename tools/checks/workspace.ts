import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readFileReadingTests } from "./git-context.ts";

export interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly dependencies: readonly string[];
  readonly hasTestScript: boolean;
  /** Tests and helpers, relative to the package, that open files directly. */
  readonly fileReadingTests: readonly string[];
}

const ROOT_GROUPS = ["apps", "packages"] as const;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const listPackageDirs = (root: string): readonly string[] =>
  ROOT_GROUPS.flatMap((group) => {
    const parent = join(root, group);
    if (!existsSync(parent)) return [];
    return readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .filter((entry) => existsSync(join(parent, entry.name, "package.json")))
      .map((entry) => `${group}/${entry.name}`);
  }).toSorted((left, right) => left.localeCompare(right));

const dependencyNames = (value: unknown): readonly string[] =>
  isRecord(value) ? Object.keys(value) : [];

const readDependencies = (raw: Record<string, unknown>): readonly string[] => [
  ...new Set(DEPENDENCY_FIELDS.flatMap((field) => dependencyNames(raw[field]))),
];

const readPackage = (root: string, dir: string): WorkspacePackage => {
  const raw: unknown = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
  if (!isRecord(raw) || typeof raw.name !== "string") {
    throw new Error(`${dir}/package.json has no package name`);
  }
  const scripts = raw.scripts;
  const hasTestScript = isRecord(scripts) && typeof scripts.test === "string";
  return {
    name: raw.name,
    dir,
    dependencies: readDependencies(raw),
    hasTestScript,
    fileReadingTests: hasTestScript ? readFileReadingTests(root, dir) : [],
  };
};

export const listPackages = (root: string): readonly WorkspacePackage[] =>
  listPackageDirs(root).map((dir) => readPackage(root, dir));
