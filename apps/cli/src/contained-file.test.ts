import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { openContainedFile } from "./contained-file.js";

const INSIDE = "inside-content-marker-1a2b";
const OUTSIDE = "outside-secret-marker-9f3c";

// node:fs/promises seam for the realpath→stat/open race: realpath delegates
// to the real implementation and returns the honest canonical path, but an
// armed one-shot swap fires between the resolution and the return — exactly
// the window where a replaced leaf or ancestor escapes the containment
// check the caller already ran on the returned string.
const fsMock = vi.hoisted(() => ({
  swap: undefined as
    { readonly at: string; readonly run: () => Promise<void> } | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  const wrapped = async (
    path: Parameters<typeof mod.realpath>[0],
    options?: Parameters<typeof mod.realpath>[1],
  ) => {
    const resolved = await mod.realpath(path, options);
    const swap = fsMock.swap;
    if (String(path) === swap?.at) {
      fsMock.swap = undefined;
      await swap.run();
    }
    return resolved;
  };
  return { ...mod, realpath: wrapped };
});

let sandbox = "";
let root = "";
let outside = "";

// `root` must be canonical (the openContainedFile contract): a tmpdir on
// macOS resolves through /var → /private/var, so realpath it like the
// servers do.
const setup = async (): Promise<void> => {
  sandbox = await mkdtemp(join(tmpdir(), "codescan-contained-"));
  await mkdir(join(sandbox, "root"));
  await mkdir(join(sandbox, "outside"));
  root = await realpath(join(sandbox, "root"));
  outside = await realpath(join(sandbox, "outside"));
  await writeFile(join(outside, "secret.txt"), OUTSIDE);
};

afterEach(async () => {
  fsMock.swap = undefined;
  if (sandbox !== "") {
    await rm(sandbox, { recursive: true, force: true });
    sandbox = "";
    root = "";
    outside = "";
  }
});

describe("openContainedFile", () => {
  it("returns a verified handle for an ordinary file under the root", async () => {
    await setup();
    const abs = join(root, "file.txt");
    await writeFile(abs, INSIDE);

    const result = await openContainedFile(root, abs);

    if (typeof result === "string") {
      expect.unreachable(`expected a contained file, got "${result}"`);
    }
    expect(result.real).toBe(abs);
    expect(result.info.isFile()).toBe(true);
    expect(await result.handle.readFile()).toEqual(Buffer.from(INSIDE));
    await result.handle.close();
  });

  it("still serves a leaf symlink whose target stays inside the root", async () => {
    await setup();
    await writeFile(join(root, "file.txt"), INSIDE);
    await symlink(join(root, "file.txt"), join(root, "alias.txt"));

    const result = await openContainedFile(root, join(root, "alias.txt"));

    if (typeof result === "string") {
      expect.unreachable(`expected a contained file, got "${result}"`);
    }
    expect(result.real).toBe(join(root, "file.txt"));
    expect(await result.handle.readFile()).toEqual(Buffer.from(INSIDE));
    await result.handle.close();
  });

  it("forbids a leaf symlink already pointing outside the root", async () => {
    await setup();
    await symlink(join(outside, "secret.txt"), join(root, "leak.txt"));

    const result = await openContainedFile(root, join(root, "leak.txt"));

    expect(result).toBe("forbidden");
  });

  it("returns missing for an absent path", async () => {
    await setup();

    const result = await openContainedFile(root, join(root, "nope.txt"));

    expect(result).toBe("missing");
  });

  it("refuses a leaf swapped to an outside symlink between realpath and open", async () => {
    await setup();
    const abs = join(root, "file.txt");
    await writeFile(abs, INSIDE);
    // The realpath resolution is already done when the leaf is replaced —
    // stat() and open() then meet a symlink the containment check never saw.
    fsMock.swap = {
      at: abs,
      run: async () => {
        await rename(abs, join(root, "file.txt.orig"));
        await symlink(join(outside, "secret.txt"), abs);
      },
    };

    const result = await openContainedFile(root, abs);

    // Outside bytes must never stream: a string verdict, never a handle.
    expect(typeof result).toBe("string");
    expect(result).toBe("missing");
    // The swapped leaf was left in place — a follow-up request still cannot
    // reach the outside file through it.
    const retry = await openContainedFile(root, abs);
    expect(retry).toBe("forbidden");
  });

  it("refuses an ancestor dir swapped to an outside symlink held through the open", async () => {
    await setup();
    await mkdir(join(root, "sub"));
    await writeFile(join(root, "sub", "file.txt"), INSIDE);
    await mkdir(join(outside, "sub"));
    await writeFile(join(outside, "sub", "file.txt"), OUTSIDE);
    const abs = join(root, "sub", "file.txt");
    // The parent component — not the leaf — is redirected after the
    // canonical path is known: O_NOFOLLOW alone cannot see this, the
    // post-open re-canonicalization must.
    fsMock.swap = {
      at: abs,
      run: async () => {
        await rename(join(root, "sub"), join(root, "sub.orig"));
        await symlink(join(outside, "sub"), join(root, "sub"), "dir");
      },
    };

    const result = await openContainedFile(root, abs);

    expect(typeof result).toBe("string");
    expect(result).toBe("forbidden");
    const sent = await readFile(join(outside, "sub", "file.txt"), "utf8");
    expect(sent).toBe(OUTSIDE);
  });
});
