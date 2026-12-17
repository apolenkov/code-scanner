import { execFileSync } from "node:child_process";
import type * as nodeFsPromises from "node:fs/promises";
import { mkdtemp, open, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { NotBoundedFileError, readBoundedText } from "./read-bounded.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof nodeFsPromises>();
  return { ...mod, open: vi.fn(mod.open) };
});

const MESSAGE = "must be a regular file up to 8 bytes";

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-bounded-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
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
    const error = await readBoundedText(path, 8, MESSAGE).catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(NotBoundedFileError);
    expect((error as Error).message).toBe(MESSAGE);
    expect((error as Error).constructor.name).toBe("NotBoundedFileError");
  });

  it("rejects a symlink and a FIFO without hanging", async () => {
    const dir = await tempDir();
    const real = join(dir, "real.txt");
    await writeFile(real, "1");
    await symlink(real, join(dir, "link.txt"));
    execFileSync("/usr/bin/mkfifo", [join(dir, "fifo")]);
    await Promise.all(
      ["link.txt", "fifo"].map((name) =>
        expect(readBoundedText(join(dir, name), 8, MESSAGE)).rejects.toBeInstanceOf(
          NotBoundedFileError,
        ),
      ),
    );
  });
});

it("rejects a different regular file opened after validation", async () => {
  const dir = await tempDir();
  const path = join(dir, "original");
  const other = join(dir, "replacement");
  await writeFile(path, "a");
  await writeFile(other, "b");
  const { open: openFile } = await vi.importActual<typeof nodeFsPromises>("node:fs/promises");
  vi.mocked(open).mockImplementationOnce((_, flags) => openFile(other, flags));
  await expect(readBoundedText(path, 8, MESSAGE)).rejects.toBeInstanceOf(NotBoundedFileError);
});
