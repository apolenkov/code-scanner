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

import { createStateCell, setCell } from "../scan-command/state-cell.js";
import { setField } from "../test-utils/async-fixture/mutable-fixture.js";
import { openContainedFile } from "./contained-file.js";

const INSIDE = "inside-content-marker-1a2b";
const OUTSIDE = "outside-secret-marker-9f3c";

// node:fs/promises seam for the realpath→stat/open race: realpath delegates
// to the real implementation and returns the honest canonical path, but an
// armed one-shot swap fires between the resolution and the return — exactly
// the window where a replaced leaf or ancestor escapes the containment
// check the caller already ran on the returned string.
const fsMock = vi.hoisted(() => ({
  swap: undefined as { readonly at: string; readonly run: () => Promise<void> } | undefined,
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
      setField(fsMock, "swap", undefined);
      await swap.run();
    }
    return resolved;
  };
  return { ...mod, realpath: wrapped };
});

const sandbox = createStateCell("");
const root = createStateCell("");
const outside = createStateCell("");

// `root` must be canonical (the openContainedFile contract): a tmpdir on
// macOS resolves through /var → /private/var, so realpath it like the
// servers do.
const setup = async (): Promise<void> => {
  setCell(sandbox, await mkdtemp(join(tmpdir(), "codescan-contained-")));
  await mkdir(join(sandbox.get(), "root"));
  await mkdir(join(sandbox.get(), "outside"));
  setCell(root, await realpath(join(sandbox.get(), "root")));
  setCell(outside, await realpath(join(sandbox.get(), "outside")));
  await writeFile(join(outside.get(), "secret.txt"), OUTSIDE);
};

afterEach(async () => {
  setField(fsMock, "swap", undefined);
  if (sandbox.get() !== "") {
    await rm(sandbox.get(), { recursive: true, force: true });
    setCell(sandbox, "");
    setCell(root, "");
    setCell(outside, "");
  }
});

describe("openContainedFile", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
  caseStep0004();
  caseStep0005();
});

function caseStep0001(): void {
  it("returns a verified handle for an ordinary file under the root", async () => {
    await setup();
    const abs = join(root.get(), "file.txt");
    await writeFile(abs, INSIDE);

    const result = await openContainedFile(root.get(), abs);

    if (typeof result === "string") {
      expect.unreachable(`expected a contained file, got "${result}"`);
    }
    expect(result.real).toBe(abs);
    expect(result.info.isFile()).toBe(true);
    expect(await result.handle.readFile()).toEqual(Buffer.from(INSIDE));
    await result.handle.close();
  });
}

function caseStep0002(): void {
  it("still serves a leaf symlink whose target stays inside the root", async () => {
    await setup();
    await writeFile(join(root.get(), "file.txt"), INSIDE);
    await symlink(join(root.get(), "file.txt"), join(root.get(), "alias.txt"));

    const result = await openContainedFile(root.get(), join(root.get(), "alias.txt"));

    if (typeof result === "string") {
      expect.unreachable(`expected a contained file, got "${result}"`);
    }
    expect(result.real).toBe(join(root.get(), "file.txt"));
    expect(await result.handle.readFile()).toEqual(Buffer.from(INSIDE));
    await result.handle.close();
  });
  it("forbids a leaf symlink already pointing outside the root", async () => {
    await setup();
    await symlink(join(outside.get(), "secret.txt"), join(root.get(), "leak.txt"));

    const result = await openContainedFile(root.get(), join(root.get(), "leak.txt"));

    expect(result).toBe("forbidden");
  });
}

function caseStep0003(): void {
  it("returns missing for an absent path", async () => {
    await setup();

    const result = await openContainedFile(root.get(), join(root.get(), "nope.txt"));

    expect(result).toBe("missing");
  });
}

function caseStep0004(): void {
  it("refuses a leaf swapped to an outside symlink between realpath and open", async () => {
    await setup();
    const abs = join(root.get(), "file.txt");
    await writeFile(abs, INSIDE);
    // The realpath resolution is already done when the leaf is replaced —
    // stat() and open() then meet a symlink the containment check never saw.
    setField(fsMock, "swap", {
      at: abs,
      run: async () => {
        await rename(abs, join(root.get(), "file.txt.orig"));
        await symlink(join(outside.get(), "secret.txt"), abs);
      },
    });

    const result = await openContainedFile(root.get(), abs);

    // Outside bytes must never stream: a string verdict, never a handle.
    expect(typeof result).toBe("string");
    expect(result).toBe("missing");
    // The swapped leaf was left in place — a follow-up request still cannot
    // reach the outside file through it.
    const retry = await openContainedFile(root.get(), abs);
    expect(retry).toBe("forbidden");
  });
}

function caseStep0005(): void {
  it("refuses an ancestor dir swapped to an outside symlink held through the open", async () => {
    await setup();
    await mkdir(join(root.get(), "sub"));
    await writeFile(join(root.get(), "sub", "file.txt"), INSIDE);
    await mkdir(join(outside.get(), "sub"));
    await writeFile(join(outside.get(), "sub", "file.txt"), OUTSIDE);
    const abs = join(root.get(), "sub", "file.txt");
    // The parent component — not the leaf — is redirected after the
    // canonical path is known: O_NOFOLLOW alone cannot see this, the
    // post-open re-canonicalization must.
    setField(fsMock, "swap", {
      at: abs,
      run: async () => {
        await rename(join(root.get(), "sub"), join(root.get(), "sub.orig"));
        await symlink(join(outside.get(), "sub"), join(root.get(), "sub"), "dir");
      },
    });

    const result = await openContainedFile(root.get(), abs);

    expect(typeof result).toBe("string");
    expect(result).toBe("forbidden");
    const sent = await readFile(join(outside.get(), "sub", "file.txt"), "utf8");
    expect(sent).toBe(OUTSIDE);
  });
}
