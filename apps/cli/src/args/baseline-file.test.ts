import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import { BaselineFileError, readBaselineFile, writeBaselineFile } from "./baseline-file.js";

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const MARKER = "SECRET-MARKER-must-not-leak";
const MAX_BYTES = 4 * 1024 * 1024;

const roots = createMutableArray<string>();

afterEach(async () => {
  await forEachSequential(roots.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
});

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-baseline-"));
  roots.push(dir);
  return dir;
};

const rejection = async (promise: Promise<unknown>): Promise<Error> => {
  const error = await promise.then(
    () => undefined,
    (error_: unknown) => error_,
  );
  expect(error).toBeInstanceOf(BaselineFileError);
  return error as Error;
};

describe("writeBaselineFile", () => {
  caseStep0001();
  caseStep0002();
});

describe("readBaselineFile", () => {
  caseStep0003();
  caseStep0004();
  caseStep0005();
  caseStep0006();
  caseStep0007();
});

function caseStep0003(): void {
  it("round-trips what writeBaselineFile wrote", async () => {
    const path = join(await tempDir(), "base.json");
    await writeBaselineFile(path, [KEY_B, KEY_A]);
    expect(await readBaselineFile(path)).toEqual(
      new Map([
        [KEY_A, 1],
        [KEY_B, 1],
      ]),
    );
  });
}

function caseStep0004(): void {
  it("counts a key that repeats and accepts a file without repeats", async () => {
    const dir = await tempDir();
    const repeated = join(dir, "repeated.json");
    await writeFile(repeated, JSON.stringify({ version: 2, keys: [KEY_A, KEY_B, KEY_A, KEY_A] }));
    expect(await readBaselineFile(repeated)).toEqual(
      new Map([
        [KEY_A, 3],
        [KEY_B, 1],
      ]),
    );
    const empty = join(dir, "empty.json");
    await writeFile(empty, JSON.stringify({ version: 2, keys: [] }));
    expect((await readBaselineFile(empty)).size).toBe(0);
  });
}

function caseStep0005(): void {
  it("rejects a symlink without reading through it", async () => {
    const dir = await tempDir();
    const real = join(dir, "real.json");
    await writeBaselineFile(real, [KEY_A]);
    const link = join(dir, "link.json");
    await symlink(real, link);
    await rejection(readBaselineFile(link));
  });
  it("rejects a FIFO without hanging", async () => {
    const path = join(await tempDir(), "fifo.json");
    execFileSync("/usr/bin/mkfifo", [path]);
    await rejection(readBaselineFile(path));
  });
  it("rejects a file above 4 MiB without echoing it", async () => {
    const path = join(await tempDir(), "big.json");
    await writeFile(path, MARKER.padEnd(MAX_BYTES + 1, "x"));
    const error = await rejection(readBaselineFile(path));
    expect(error.message).not.toContain(MARKER);
  });
}

function caseStep0006(): void {
  it("rejects a missing file", async () => {
    await rejection(readBaselineFile(join(await tempDir(), "missing.json")));
  });
  it("tells how to migrate a version 1 (unkeyed sha256) file, without its content", async () => {
    const path = join(await tempDir(), "v1.json");
    await writeFile(path, JSON.stringify({ version: 1, keys: [KEY_A, MARKER] }));
    const error = await rejection(readBaselineFile(path));
    expect(error.message).toContain("is version 1 (unkeyed sha256)");
    expect(error.message).toContain("run once with --write-baseline only (without --baseline)");
    expect(error.message).not.toContain(MARKER);
  });
}

function caseStep0007(): void {
  it.each([
    ["not JSON", `${MARKER} {`],
    ["a JSON string", JSON.stringify(MARKER)],
    ["no keys", JSON.stringify({ version: 2 })],
    ["an unknown version", JSON.stringify({ version: 3, keys: [] })],
    ["keys not an array", JSON.stringify({ version: 2, keys: MARKER })],
    ["a key that is not 64 hex", JSON.stringify({ version: 2, keys: [MARKER] })],
    ["an uppercase key", JSON.stringify({ version: 2, keys: ["A".repeat(64)] })],
    ["a non-string key", JSON.stringify({ version: 2, keys: [7, MARKER] })],
    ["an extra field", JSON.stringify({ version: 2, keys: [], note: MARKER })],
  ])("rejects %s with a message that carries no file content", async (_, text) => {
    const path = join(await tempDir(), "bad.json");
    await writeFile(path, text);
    const error = await rejection(readBaselineFile(path));
    expect(error.message).not.toContain(MARKER);
  });
}

function caseStep0001(): void {
  it("writes sorted keys, repeats kept, as version 2 JSON with mode 0600", async () => {
    const path = join(await tempDir(), "base.json");
    await writeBaselineFile(path, [KEY_B, KEY_A, KEY_B]);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      version: 2,
      keys: [KEY_A, KEY_B, KEY_B],
    });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });
  it("tightens the mode of an existing file and leaves no temp file", async () => {
    const dir = await tempDir();
    const path = join(dir, "base.json");
    await writeFile(path, "old", { mode: 0o644 });
    await writeBaselineFile(path, [KEY_A]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(dir)).toEqual(["base.json"]);
  });
}

function caseStep0002(): void {
  it("replaces a symlink at the destination instead of writing through it", async () => {
    const dir = await tempDir();
    const victim = join(dir, "victim.txt");
    await writeFile(victim, "untouched");
    const path = join(dir, "base.json");
    await symlink(victim, path);
    await writeBaselineFile(path, [KEY_A]);
    expect(await readFile(victim, "utf8")).toBe("untouched");
    expect((await stat(path)).isFile()).toBe(true);
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
      keys: [KEY_A],
    });
  });
  it("reports a missing directory without the keys", async () => {
    const dir = await tempDir();
    const error = await rejection(writeBaselineFile(join(dir, "no", "base.json"), [KEY_A]));
    expect(error.message).not.toContain(KEY_A);
  });
}
