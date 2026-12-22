// Tests for the folder-size and test-naming structure gate.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { checkStructure, main } from "./structure-check.js";

const withFixture = (populate: (root: string) => void, check: (root: string) => void): void => {
  const root = mkdtempSync(join(tmpdir(), "structure-check-"));
  populate(root);
  try {
    check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const writeSources = (root: string, dir: string, count: number): void => {
  const folder = join(root, dir);
  mkdirSync(folder, { recursive: true });
  Array.from({ length: count }, (_, index) => {
    writeFileSync(join(folder, `file-${String(index)}.ts`), "export const value = 1;\n");
    return index;
  });
};

const folderSizeCases = (): void => {
  it("allows at most twelve TypeScript files in a folder", () => {
    withFixture(
      (root) => {
        writeSources(root, "packages/demo/src", 12);
      },
      (root) => {
        expect(checkStructure(root)).toEqual([]);
      },
    );
  });

  it("reports a folder with more than twelve TypeScript files", () => {
    withFixture(
      (root) => {
        writeSources(root, "packages/demo/src", 13);
      },
      (root) => {
        expect(checkStructure(root)).toEqual([
          "packages/demo/src: 13 TypeScript files directly in one folder (max 12)",
        ]);
      },
    );
  });
};

const namingCases = (): void => {
  it("rejects spec files and non-kebab test names", () => {
    withFixture(
      (root) => {
        writeSources(root, "packages/demo/src", 1);
        writeFileSync(join(root, "packages/demo/src/example.spec.ts"), "export {};\n");
        writeFileSync(join(root, "packages/demo/src/Bad.test.ts"), "export {};\n");
      },
      (root) => {
        expect(checkStructure(root)).toEqual([
          "packages/demo/src/Bad.test.ts: tests are named <kebab-name>.test.ts or <kebab-name>.test.tsx",
          "packages/demo/src/example.spec.ts: tests are named <kebab-name>.test.ts or <kebab-name>.test.tsx",
        ]);
      },
    );
  });
};

/** Runs `check` over a repository with this many sources in tools/. */
const withToolSources = (count: number, check: (root: string) => void): void => {
  withFixture((root) => {
    writeSources(root, "tools", count);
  }, check);
};

const mainCases = (): void => {
  it("returns a non-zero exit code from main when violations exist", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      withToolSources(13, (root) => {
        expect(main(root)).toBe(1);
        expect(error).toHaveBeenCalledWith(expect.stringContaining("tools: 13 TypeScript files"));
      });
    } finally {
      error.mockRestore();
    }
  });

  it("prints an ok summary from main for a valid tree", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      withToolSources(1, (root) => {
        expect(main(root)).toBe(0);
        expect(log).toHaveBeenCalledWith(expect.stringContaining("structure-check: ok"));
      });
    } finally {
      log.mockRestore();
    }
  });
};

describe("structure check", () => {
  folderSizeCases();
  namingCases();
  mainCases();
});
