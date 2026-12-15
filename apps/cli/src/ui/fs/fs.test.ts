import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { setField, updateField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { listUiDirectories } from "./fs.js";

const realpathCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  const counted = async (
    path: Parameters<typeof mod.realpath>[0],
    options?: Parameters<typeof mod.realpath>[1],
  ) => {
    updateField(realpathCalls, "count", (currentValue) => currentValue + 1);
    return mod.realpath(path, options);
  };
  return { ...mod, realpath: counted };
});

const base = createStateCell<string>(undefined as unknown as string);
const home = createStateCell<string>(undefined as unknown as string);

const query = (path?: string, hidden?: string): URL => {
  const url = new URL("http://localhost/api/fs");
  if (path !== undefined) url.searchParams.set("path", path);
  if (hidden !== undefined) url.searchParams.set("hidden", hidden);
  return url;
};

const list = (url = query()) => listUiDirectories(url, () => home.get());

beforeEach(async () => {
  setCell(base, await realpath(await mkdtemp(join(tmpdir(), "ui-fs-"))));
  setCell(home, join(base.get(), "home"));
  await mkdir(home.get());
});

afterEach(async () => {
  await rm(base.get(), { recursive: true, force: true });
});

describe("dashboard folder browser", () => {
  it("defaults to canonical HOME and exposes sorted directories with git markers only", async () => {
    await mkdir(join(home.get(), "zulu", ".git"), { recursive: true });
    await mkdir(join(home.get(), "alpha"));
    await mkdir(join(home.get(), "plain"));
    await writeFile(join(home.get(), "alpha", ".git"), "gitdir: elsewhere");
    await writeFile(join(home.get(), "file.txt"), "not a directory");
    await splitStep0002();
  });

  it("skips a self-referential symlink instead of failing the listing", async () => {
    await mkdir(join(home.get(), "plain"));
    await symlink("loop", join(home.get(), "loop"));
    expect((await list()).entries.map((entry) => entry.name)).toEqual(["plain"]);
  });

  it("shows hidden directories only on request and never exposes secret directory aliases", async () => {
    await splitStep0004();
  });

  it("answers identically for present and missing paths behind an external symlink", async () => {
    await mkdir(join(base.get(), "outside", "exists"), { recursive: true });
    await symlink(join(base.get(), "outside"), join(home.get(), "out"));
    await forEachSequential(["exists", "missing"], async (name) => {
      await expect(list(query(join(home.get(), "out", name)))).rejects.toMatchObject({
        code: "outside-home",
        status: 403,
      });
    });
  });

  splitStep0012();
});

function splitStep0001(): void {
  it("caps sorted results at 2000 and reports truncation only when more directories exist", async () => {
    await Promise.all(
      Array.from({ length: 2000 }, (_, index) =>
        mkdir(join(home.get(), `dir-${String(index).padStart(4, "0")}`)),
      ),
    );
    expect((await list()).truncated).not.toBe(true);
    await mkdir(join(home.get(), "extra"));
    const result = await list();
    expect(result.entries).toHaveLength(2000);
    expect(result.entries[0]?.name).toBe("dir-0000");
    expect(result.entries.at(-1)?.name).toBe("dir-1999");
    expect(result.truncated).toBe(true);
    await symlink(base.get(), join(home.get(), "zz-escape"));
    const skipped = await list();
    expect(skipped.entries).toHaveLength(2000);
    expect(skipped.entries.some((entry) => entry.name === "zz-escape")).toBe(false);
    expect(skipped.truncated).toBe(true);
  });
}

async function splitStep0002(): Promise<void> {
  const alias = join(base.get(), "home-alias");
  await symlink(home.get(), alias);
  expect(await listUiDirectories(query(), () => alias)).toEqual({
    path: home.get(),
    parent: null,
    entries: [
      { name: "alpha", path: join(home.get(), "alpha"), isGit: true },
      { name: "plain", path: join(home.get(), "plain"), isGit: false },
      { name: "zulu", path: join(home.get(), "zulu"), isGit: true },
    ],
  });
  expect(await list(query(join(home.get(), "alpha")))).toEqual({
    path: join(home.get(), "alpha"),
    parent: home.get(),
    entries: [],
  });
}

function splitStep0003(): void {
  it("stops canonicalizing entries once the limit is reached", async () => {
    await Promise.all(
      Array.from({ length: 2500 }, (_, index) =>
        mkdir(join(home.get(), `dir-${String(index).padStart(4, "0")}`)),
      ),
    );
    setField(realpathCalls, "count", 0);
    const result = await list();
    expect(result.entries).toHaveLength(2000);
    expect(result.truncated).toBe(true);
    expect(realpathCalls.count).toBeLessThan(4500);
  });
  splitStep0001();
}

async function splitStep0004(): Promise<void> {
  await forEachSequential(
    ["visible", ".notes", ".ssh", ".gnupg", ".aws", ".code-scanner"],
    async (name) => {
      await mkdir(join(home.get(), name));
    },
  );
  await symlink(join(home.get(), ".ssh"), join(home.get(), "secret-alias"));
  expect((await list()).entries.map((entry) => entry.name)).toEqual(["visible"]);
  expect((await list(query(undefined, "1"))).entries.map((entry) => entry.name)).toEqual([
    ".notes",
    "visible",
  ]);
}

async function splitStep0005(): Promise<void> {
  await mkdir(`${home.get()}-neighbor`);
  await forEachSequential(
    [base.get(), `${home.get()}-neighbor`, join(base.get(), "missing")],
    async (path) => {
      await expect(list(query(path))).rejects.toMatchObject({
        code: "outside-home",
        status: 403,
      });
    },
  );
}

async function splitStep0006(): Promise<void> {
  await writeFile(join(home.get(), "file.txt"), "data");
  await expect(list(query(join(home.get(), "missing")))).rejects.toMatchObject({
    code: "not-directory",
    status: 404,
  });
  await expect(list(query(join(home.get(), "file.txt")))).rejects.toMatchObject({
    code: "not-directory",
    status: 422,
  });
}

function splitStep0007(): void {
  it.each(["relative", "", "/bad\0path"])("rejects invalid path %j", async (path) => {
    await expect(list(query(path))).rejects.toMatchObject({
      code: "invalid-request",
      status: 422,
    });
  });
  it("distinguishes a missing path from a regular file without exposing filesystem errors", async () => {
    await splitStep0006();
  });
  it("rejects hidden values outside the query contract", async () => {
    await expect(list(query(undefined, "true"))).rejects.toMatchObject({
      code: "invalid-request",
      status: 422,
    });
  });
  splitStep0003();
}

function splitStep0008(): void {
  it.each(["..", "%2e%2e"])("rejects traversal using %s", async (segment) => {
    const url = new URL(`http://localhost/api/fs?path=${home.get()}/${segment}`);
    await expect(list(url)).rejects.toMatchObject({
      code: "outside-home",
      status: 403,
    });
  });
  it("denies absolute paths outside HOME, including a common path prefix", async () => {
    await splitStep0005();
  });
  splitStep0007();
}

function splitStep0009(): void {
  it("resolves safe internal symlinks and canonical parents", async () => {
    await mkdir(join(home.get(), "work", "repo"), { recursive: true });
    await symlink(join(home.get(), "work", "repo"), join(home.get(), "alias"));
    expect(await list(query(join(home.get(), "alias")))).toEqual({
      path: join(home.get(), "work", "repo"),
      parent: join(home.get(), "work"),
      entries: [],
    });
  });
  splitStep0008();
}

function splitStep0010(): void {
  it("skips an external entry in listings but rejects a direct escape request", async () => {
    await mkdir(join(base.get(), "outside"));
    await mkdir(join(home.get(), "plain"));
    await symlink(join(base.get(), "outside"), join(home.get(), "escape"));
    expect((await list()).entries.map((entry) => entry.name)).toEqual(["plain"]);
    await expect(list(query(join(home.get(), "escape")))).rejects.toMatchObject({
      code: "outside-home",
      status: 403,
    });
  });
  splitStep0009();
}

function splitStep0011(): void {
  it("denies a direct alias into secret directories", async () => {
    await mkdir(join(home.get(), ".ssh"));
    await symlink(join(home.get(), ".ssh"), join(home.get(), "alias"));
    await expect(list(query(join(home.get(), "alias")))).rejects.toMatchObject({
      code: "outside-home",
      status: 403,
    });
  });
  splitStep0010();
}

function splitStep0012(): void {
  it.each([".ssh", ".gnupg", ".aws", ".code-scanner"])(
    "denies direct access below %s",
    async (name) => {
      const nested = join(home.get(), name, "nested");
      await mkdir(nested, { recursive: true });
      await expect(list(query(nested, "1"))).rejects.toMatchObject({
        code: "outside-home",
        status: 403,
      });
    },
  );
  splitStep0011();
}
