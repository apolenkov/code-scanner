// Tests for the Vitest global environment isolation setup.
import { existsSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { setup } from "../vitest-global-setup.js";

const expectIsolatedDirectories = (
  root: string,
  previousHome: string | undefined,
  previousTmpdir: string | undefined,
): void => {
  expect(homedir()).not.toBe(previousHome);
  expect(tmpdir()).not.toBe(previousTmpdir);
  expect(dirname(tmpdir())).toBe(root);
  [root, homedir(), tmpdir()].forEach((path) => {
    expect(statSync(path).isDirectory()).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o700);
  });
};

describe("test environment isolation", () => {
  it("isolates home and temporary files in a private root and restores the environment", () => {
    const previousHome = process.env.HOME;
    const previousTmpdir = process.env.TMPDIR;
    const teardown = setup();
    const root = dirname(homedir());
    try {
      expectIsolatedDirectories(root, previousHome, previousTmpdir);
    } finally {
      teardown();
    }
    expect(process.env.HOME).toBe(previousHome);
    expect(process.env.TMPDIR).toBe(previousTmpdir);
    expect(existsSync(root)).toBe(false);
  });

  it("removes an initially absent HOME override on teardown", () => {
    vi.stubEnv("HOME", undefined);
    try {
      const teardown = setup();
      const root = dirname(homedir());
      teardown();
      expect(process.env.HOME).toBeUndefined();
      expect(existsSync(root)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
