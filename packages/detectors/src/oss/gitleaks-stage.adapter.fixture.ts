import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, expect } from "vitest";

import { stageTrackedGitleaksFiles } from "./gitleaks-stage.adapter.js";

const roots: string[] = [];

export const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), "gitleaks-stage-test-"));
  roots.push(root);
  return root;
};

export const caseInsensitiveTmpFs = (() => {
  const root = mkdtempSync(join(tmpdir(), "corp-case-probe-"));
  const mixed = join(root, "CaseProbe");
  try {
    writeFileSync(mixed, "probe");
    return existsSync(join(root, "caseprobe"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
})();

export const writeFile = (root: string, path: string, text: string): void => {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};

export const writeBytes = (root: string, path: string, bytes: Buffer): void => {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
};

/** Read-phase size cap the production pipeline defaults to (1 MiB). */
export const MAX_FILE_BYTES = 1024 * 1024;

export const stageText = async (
  root: string,
  path: string,
  maxFileBytes = MAX_FILE_BYTES,
): Promise<Buffer> => {
  const workspace = makeRoot();
  const scanRoot = join(workspace, "source");
  mkdirSync(scanRoot);
  const staged = await stageTrackedGitleaksFiles(
    root,
    scanRoot,
    new Set([path]),
    maxFileBytes,
  );
  expect([...staged]).toEqual([path]);
  return readFileSync(join(scanRoot, path));
};
export const registerCleanup = (): void => {
  afterEach(() => {
    roots
      .splice(0)
      .forEach((root) => rmSync(root, { recursive: true, force: true }));
  });
};
