import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { NotBoundedFileError, readBoundedText } from "./read-bounded.js";

const MESSAGE = "must be a regular file up to 8 bytes";
const roots: string[] = [];

afterEach(async () => {
  for (const dir of roots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-bounded-"));
  roots.push(dir);
  return dir;
};

describe("readBoundedText", () => {
  it("reads a regular file within the cap", async () => {
    const path = join(await tempDir(), "ok.txt");
    await writeFile(path, "12345678");
    expect(await readBoundedText(path, 8, MESSAGE)).toBe("12345678");
  });

  it("rejects a file above the cap with the caller's message only", async () => {
    const path = join(await tempDir(), "big.txt");
    await writeFile(path, "SECRET-123456789");
    const error = await readBoundedText(path, 8, MESSAGE).catch(
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(NotBoundedFileError);
    expect((error as Error).message).toBe(MESSAGE);
  });

  it("rejects a symlink and a FIFO without hanging", async () => {
    const dir = await tempDir();
    const real = join(dir, "real.txt");
    await writeFile(real, "1");
    await symlink(real, join(dir, "link.txt"));
    execFileSync("/usr/bin/mkfifo", [join(dir, "fifo")]);
    for (const name of ["link.txt", "fifo"]) {
      await expect(
        readBoundedText(join(dir, name), 8, MESSAGE),
      ).rejects.toBeInstanceOf(NotBoundedFileError);
    }
  });
});
