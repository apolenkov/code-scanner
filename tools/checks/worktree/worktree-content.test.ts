import fs, {
  chmodSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { compareTrackedContents } from "./worktree-content.ts";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof fs>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

// Git blob IDs for the four bytes "body", without a trailing newline.
const SHA1 = "fb4c35e739d53994aba7d3e0416a1082f11bfbba";
const SHA256 = "ace00670121e87a8e442ea9c1b74c16e95564f9d9ffcdb503a0b44db763c220a";
const BODY = "body";
const REGULAR = "100644";
const EXECUTABLE = "100755";
const LINK = "120000";
const MODE_FILE = 0o644;
const MODE_EXEC = 0o755;

const fixture = (): string => {
  const dir = mkdtempDisposableSync(join(tmpdir(), "tracked-"));
  onTestFinished(() => {
    dir.remove();
  });
  return dir.path;
};

const entry = (path: string, mode = REGULAR, id = SHA1): string => `${mode} blob ${id}\t${path}`;

test.each([SHA1, SHA256])("compares bytes even when size and mtime match for %s", (id) => {
  const root = fixture();
  const file = join(root, "file");
  const time = new Date("2026-01-01T00:00:00Z");
  const entries = [entry("file", REGULAR, id)];
  writeFileSync(file, BODY);
  utimesSync(file, time, time);
  const expected = { size: BODY.length, mtimeMs: time.getTime() };
  expect(statSync(file)).toMatchObject(expected);
  expect(compareTrackedContents(root, entries)).toEqual([]);

  const replacement = join(root, "replacement");
  writeFileSync(replacement, "edit");
  renameSync(replacement, file);
  utimesSync(file, time, time);
  expect(statSync(file)).toMatchObject(expected);
  expect(compareTrackedContents(root, entries)).toEqual(["file"]);
});

test("reads the opened file even if a matching link replaces it before reading", () => {
  const root = fixture();
  const file = join(root, "file");
  const link = join(root, "link");
  writeFileSync(file, "edit");
  writeFileSync(join(root, "target"), BODY);
  symlinkSync("target", link);
  const spy = vi
    .mocked(readFileSync)
    .mockClear()
    .mockImplementationOnce((source) => {
      renameSync(link, file);
      return fs.readFileSync(source);
    });
  expect(compareTrackedContents(root, [entry("file")])).toEqual(["file"]);
  expect(spy).toHaveBeenCalledWith(expect.any(Number));
});

test("detects both changes to owner execute permission without a byte change", () => {
  const root = fixture();
  const file = join(root, "tool");
  writeFileSync(file, BODY);
  chmodSync(file, MODE_EXEC);
  expect(compareTrackedContents(root, [entry("tool", EXECUTABLE)])).toEqual([]);
  expect(compareTrackedContents(root, [entry("tool")])).toEqual(["tool"]);
  chmodSync(file, MODE_FILE);
  expect(compareTrackedContents(root, [entry("tool", EXECUTABLE)])).toEqual(["tool"]);
});

test("without file modes still detects changed bytes and a replaced file type", () => {
  const root = fixture();
  const file = join(root, "tool");
  const options = { fileMode: false };
  writeFileSync(file, BODY);
  chmodSync(file, MODE_EXEC);
  symlinkSync("tool", join(root, "link"));
  expect(compareTrackedContents(root, [entry("tool")], options)).toEqual([]);
  expect(compareTrackedContents(root, [entry("link")], options)).toEqual(["link"]);
  writeFileSync(file, "edit");
  expect(compareTrackedContents(root, [entry("tool")], options)).toEqual(["tool"]);
});

test("compares link text, never the bytes at the target or a substituted file", () => {
  const root = fixture();
  writeFileSync(join(root, BODY), "different");
  symlinkSync(BODY, join(root, "link"));
  symlinkSync("other", join(root, "retargeted"));
  writeFileSync(join(root, "other"), BODY);
  const entries = [entry("link", LINK), entry("retargeted", LINK), entry("other", LINK)];
  expect(compareTrackedContents(root, entries)).toEqual(["retargeted", "other"]);
  expect(compareTrackedContents(root, [entry("retargeted")])).toEqual(["retargeted"]);
});

test("rejects a substituted parent even when a nested file still has the right bytes", () => {
  const root = fixture();
  const folder = join(root, "nested");
  mkdirSync(folder);
  writeFileSync(join(folder, "file"), BODY);
  const entries = [entry("nested/file")];
  expect(compareTrackedContents(root, entries)).toEqual([]);
  renameSync(folder, join(root, "moved"));
  symlinkSync("moved", folder, "dir");
  expect(compareTrackedContents(root, entries)).toEqual(["nested/file"]);
});

test("reports missing and type-changed files in tree order", () => {
  const root = fixture();
  mkdirSync(join(root, "dir"));
  writeFileSync(join(root, "same"), BODY);
  const entries = [entry("missing"), entry("same"), entry("dir")];
  expect(compareTrackedContents(root, entries)).toEqual(["missing", "dir"]);
});

test.each(["160000 commit", "160000 blob", "100644 tree"])("rejects %s entries", (kind) => {
  const root = fixture();
  expect(() => compareTrackedContents(root, [`${kind} ${SHA1}\tmodule`])).toThrow(
    "unsupported tracked tree entry",
  );
});
