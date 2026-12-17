import { mkdir, mkdtemp, realpath, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { setRealpathSwap } from "../../test-utils/async-fixture/realpath-race.fixture.js";
import { listUiDirectories } from "./fs.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("../../test-utils/async-fixture/realpath-race.fixture.js")).wrapRealpathRace(
    importOriginal,
  ),
);

const sandbox = createStateCell("");

afterEach(async () => {
  setRealpathSwap(undefined);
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
      setRealpathSwap({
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
