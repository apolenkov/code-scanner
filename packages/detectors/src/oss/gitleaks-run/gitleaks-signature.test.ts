// Facts about gitleaks 8.30.1 behind the staging rename (see
// gitleaks-stage-names.ts): a file whose first bytes carry an `application/*`
// signature is skipped under ANY name, so the rename helps only headerless
// files. Runs the real binary; the binary is required.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { resolveGitleaksBinary } from "./gitleaks-binary.js";
import { nodeExec } from "./gitleaks-exec.js";

const gitleaksBin = resolveGitleaksBinary();
// Built at run time so the repository holds no key-shaped literal.
const KEY_LINE = `\naws_access_key_id = "${["AKIA", "Q7XJ2MZP5TWN4HVB"].join("")}"\n`;
const PE_HEAD = Buffer.concat([
  Buffer.from("MZ"),
  Buffer.alloc(58),
  Buffer.from([0x80, 0, 0, 0]),
  Buffer.alloc(60),
  Buffer.from("PE\0\0"),
]);
const ELF_HEAD = Buffer.concat([
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]),
  Buffer.alloc(56),
]);
const ZIP_HEAD = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4, 20]), Buffer.alloc(24)]);
const PLAIN_HEAD = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 9, 10]);

const FILES: ReadonlyMap<string, Buffer> = new Map([
  ["plain.bin.codescan.txt", PLAIN_HEAD],
  ["plain.pdb.codescan.txt", PLAIN_HEAD],
  ["pe.dll.codescan.txt", PE_HEAD],
  ["pe.bin.codescan.txt", PE_HEAD],
  ["elf.bin.codescan.txt", ELF_HEAD],
  ["zip-head.bin.codescan.txt", ZIP_HEAD],
]);

const scanArgs = (dir: string): readonly string[] => [
  "dir",
  join(dir, "scan"),
  "--report-format",
  "json",
  "--report-path",
  join(dir, "report.json"),
  "--exit-code",
  "0",
];

describe("gitleaks file signatures — real binary", () => {
  it("scans a headerless file under the renamed name and skips PE/ELF/zip signatures", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oss-signature-"));
    onTestFinished(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    mkdirSync(join(dir, "scan"));
    FILES.forEach((head, name) => {
      writeFileSync(join(dir, "scan", name), Buffer.concat([head, Buffer.from(KEY_LINE)]));
    });
    await nodeExec(gitleaksBin?.path ?? "gitleaks", scanArgs(dir), {
      cwd: dir,
      timeout: 30_000,
      env: {},
    });
    const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) as {
      File: string;
    }[];
    const scanned = report
      .map(({ File }) => File.split("/").at(-1))
      .toSorted((a, b) => String(a).localeCompare(String(b)));
    expect(scanned).toEqual(["plain.bin.codescan.txt", "plain.pdb.codescan.txt"]);
  });
});
