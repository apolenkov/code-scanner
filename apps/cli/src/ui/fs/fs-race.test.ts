import type * as nodeFsPromises from "node:fs/promises";
import { mkdir, mkdtemp, realpath, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { listUiDirectories } from "./fs.js";

const fsMock = vi.hoisted(() => ({
  swap: undefined as { readonly at: string; readonly run: () => Promise<void> } | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof nodeFsPromises>();
  const wrapped = async (
    path: Parameters<typeof mod.realpath>[0],
    options?: Parameters<typeof mod.realpath>[1],
  ) => {
    const resolved = await mod.realpath(path, options);
    const swap = fsMock.swap;
    if (String(path) === swap?.at) {
      setField(fsMock, "swap", undefined);
      await swap.run();
    }
    return resolved;
  };
  return { ...mod, realpath: wrapped };
});

const sandbox = createStateCell("");

afterEach(async () => {
  setField(fsMock, "swap", undefined);
  if (sandbox.get() !== "") {
    await rm(sandbox.get(), { recursive: true, force: true });
    setCell(sandbox, "");
  }
});

describe("folder browser entry containment during enumeration", () => {
  it.each(["outside", "secret"])(
    "rejects an entry replaced by a persistent %s symlink after canonicalization",
    async (destination) => {
      setCell(sandbox, await realpath(await mkdtemp(join(tmpdir(), "ui-fs-race-"))));
      const home = join(sandbox.get(), "home");
      const repo = join(home, "repo");
      const target =
        destination === "outside" ? join(sandbox.get(), "outside") : join(home, ".ssh");
      await mkdir(repo, { recursive: true });
      await mkdir(join(target, ".git"), { recursive: true });
      // Resolution reports the original directory, but subsequent metadata
      // reads see the replacement. Keep the symlink in place after the read.
      setField(fsMock, "swap", {
        at: repo,
        run: async () => {
          await rename(repo, join(sandbox.get(), "original"));
          await symlink(target, repo);
        },
      });

      await expect(
        listUiDirectories(new URL("http://localhost/api/fs"), () => home),
      ).rejects.toMatchObject({ code: "outside-home", status: 403 });
      expect(await realpath(repo)).toBe(target);
    },
  );
});
