import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listUiDirectories } from "./ui-fs.js";

const realpathCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  const counted = async (
    path: Parameters<typeof mod.realpath>[0],
    options?: Parameters<typeof mod.realpath>[1],
  ) => {
    realpathCalls.count += 1;
    return mod.realpath(path, options);
  };
  return { ...mod, realpath: counted };
});

let base: string;
let home: string;

const query = (path?: string, hidden?: string): URL => {
  const url = new URL("http://localhost/api/fs");
  if (path !== undefined) url.searchParams.set("path", path);
  if (hidden !== undefined) url.searchParams.set("hidden", hidden);
  return url;
};

const list = (url = query()) => listUiDirectories(url, () => home);

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "ui-fs-")));
  home = join(base, "home");
  await mkdir(home);
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("dashboard folder browser", () => {
  it("defaults to canonical HOME and exposes sorted directories with git markers only", async () => {
    await mkdir(join(home, "zulu", ".git"), { recursive: true });
    await mkdir(join(home, "alpha"));
    await mkdir(join(home, "plain"));
    await writeFile(join(home, "alpha", ".git"), "gitdir: elsewhere");
    await writeFile(join(home, "file.txt"), "not a directory");
    const alias = join(base, "home-alias");
    await symlink(home, alias);
    expect(await listUiDirectories(query(), () => alias)).toEqual({
      path: home,
      parent: null,
      entries: [
        { name: "alpha", path: join(home, "alpha"), isGit: true },
        { name: "plain", path: join(home, "plain"), isGit: false },
        { name: "zulu", path: join(home, "zulu"), isGit: true },
      ],
    });
    expect(await list(query(join(home, "alpha")))).toEqual({
      path: join(home, "alpha"),
      parent: home,
      entries: [],
    });
  });

  it("skips a self-referential symlink instead of failing the listing", async () => {
    await mkdir(join(home, "plain"));
    await symlink("loop", join(home, "loop"));
    expect((await list()).entries.map((entry) => entry.name)).toEqual([
      "plain",
    ]);
  });

  it("shows hidden directories only on request and never exposes secret directory aliases", async () => {
    for (const name of [
      "visible",
      ".notes",
      ".ssh",
      ".gnupg",
      ".aws",
      ".code-scanner",
    ]) {
      await mkdir(join(home, name));
    }
    await symlink(join(home, ".ssh"), join(home, "secret-alias"));
    expect((await list()).entries.map((entry) => entry.name)).toEqual([
      "visible",
    ]);
    expect(
      (await list(query(undefined, "1"))).entries.map((entry) => entry.name),
    ).toEqual([".notes", "visible"]);
  });

  it("answers identically for present and missing paths behind an external symlink", async () => {
    await mkdir(join(base, "outside", "exists"), { recursive: true });
    await symlink(join(base, "outside"), join(home, "out"));
    for (const name of ["exists", "missing"]) {
      await expect(list(query(join(home, "out", name)))).rejects.toMatchObject({
        code: "outside-home",
        status: 403,
      });
    }
  });

  it.each([".ssh", ".gnupg", ".aws", ".code-scanner"])(
    "denies direct access below %s",
    async (name) => {
      const nested = join(home, name, "nested");
      await mkdir(nested, { recursive: true });
      await expect(list(query(nested, "1"))).rejects.toMatchObject({
        code: "outside-home",
        status: 403,
      });
    },
  );

  it("denies a direct alias into secret directories", async () => {
    await mkdir(join(home, ".ssh"));
    await symlink(join(home, ".ssh"), join(home, "alias"));
    await expect(list(query(join(home, "alias")))).rejects.toMatchObject({
      code: "outside-home",
      status: 403,
    });
  });

  it("skips an external entry in listings but rejects a direct escape request", async () => {
    await mkdir(join(base, "outside"));
    await mkdir(join(home, "plain"));
    await symlink(join(base, "outside"), join(home, "escape"));
    expect((await list()).entries.map((entry) => entry.name)).toEqual([
      "plain",
    ]);
    await expect(list(query(join(home, "escape")))).rejects.toMatchObject({
      code: "outside-home",
      status: 403,
    });
  });

  it("resolves safe internal symlinks and canonical parents", async () => {
    await mkdir(join(home, "work", "repo"), { recursive: true });
    await symlink(join(home, "work", "repo"), join(home, "alias"));
    expect(await list(query(join(home, "alias")))).toEqual({
      path: join(home, "work", "repo"),
      parent: join(home, "work"),
      entries: [],
    });
  });

  it.each(["..", "%2e%2e"])("rejects traversal using %s", async (segment) => {
    const url = new URL(`http://localhost/api/fs?path=${home}/${segment}`);
    await expect(list(url)).rejects.toMatchObject({
      code: "outside-home",
      status: 403,
    });
  });

  it("denies absolute paths outside HOME, including a common path prefix", async () => {
    await mkdir(`${home}-neighbor`);
    for (const path of [base, `${home}-neighbor`, join(base, "missing")]) {
      await expect(list(query(path))).rejects.toMatchObject({
        code: "outside-home",
        status: 403,
      });
    }
  });

  it.each(["relative", "", "/bad\0path"])(
    "rejects invalid path %j",
    async (path) => {
      await expect(list(query(path))).rejects.toMatchObject({
        code: "invalid-request",
        status: 422,
      });
    },
  );

  it("distinguishes a missing path from a regular file without exposing filesystem errors", async () => {
    await writeFile(join(home, "file.txt"), "data");
    await expect(list(query(join(home, "missing")))).rejects.toMatchObject({
      code: "not-directory",
      status: 404,
    });
    await expect(list(query(join(home, "file.txt")))).rejects.toMatchObject({
      code: "not-directory",
      status: 422,
    });
  });

  it("rejects hidden values outside the query contract", async () => {
    await expect(list(query(undefined, "true"))).rejects.toMatchObject({
      code: "invalid-request",
      status: 422,
    });
  });

  it("stops canonicalizing entries once the limit is reached", async () => {
    await Promise.all(
      Array.from({ length: 2500 }, (_, index) =>
        mkdir(join(home, `dir-${String(index).padStart(4, "0")}`)),
      ),
    );
    realpathCalls.count = 0;
    const result = await list();
    expect(result.entries).toHaveLength(2000);
    expect(result.truncated).toBe(true);
    expect(realpathCalls.count).toBeLessThan(4500);
  });

  it("caps sorted results at 2000 and reports truncation only when more directories exist", async () => {
    await Promise.all(
      Array.from({ length: 2000 }, (_, index) =>
        mkdir(join(home, `dir-${String(index).padStart(4, "0")}`)),
      ),
    );
    expect((await list()).truncated).not.toBe(true);
    await mkdir(join(home, "extra"));
    const result = await list();
    expect(result.entries).toHaveLength(2000);
    expect(result.entries[0]?.name).toBe("dir-0000");
    expect(result.entries.at(-1)?.name).toBe("dir-1999");
    expect(result.truncated).toBe(true);
    await symlink(base, join(home, "zz-escape"));
    const skipped = await list();
    expect(skipped.entries).toHaveLength(2000);
    expect(skipped.entries.some((entry) => entry.name === "zz-escape")).toBe(
      false,
    );
    expect(skipped.truncated).toBe(true);
  });
});
