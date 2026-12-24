// The archive run caps every file gitleaks writes (`ulimit -f`), on the real
// binary and a real sh. A tar.gz holding a STORED zip of zeros is tiny
// compressed, but gitleaks copies the inner zip whole into TMPDIR. The
// injected limit is a few KiB, nothing big is written. The key inside the
// nested archive is found under the default limit and not under the small one.

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, gzipSync } from "node:zlib";

import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "../gitleaks-run/corp-toml.js";
import { resolveGitleaksBinary } from "../gitleaks-run/gitleaks-binary.js";
import { nodeExec } from "../gitleaks-run/gitleaks-exec.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";

const gitleaksBin = resolveGitleaksBinary();
const INNER_BYTES = 64 * 1024;
const TAR_BLOCK = 512;

const le = (value: number, bytes: 2 | 4): Buffer => {
  const out = Buffer.alloc(bytes);
  if (bytes === 2) out.writeUInt16LE(value);
  else out.writeUInt32LE(value);
  return out;
};

/** A zip with one STORED entry. */
const storedZip = (name: string, data: Buffer): Buffer => {
  const label = Buffer.from(name);
  const fields = Buffer.concat([
    le(20, 2),
    le(0, 2),
    le(0, 2),
    le(0, 2),
    le(0x21, 2),
    le(crc32(data), 4),
    le(data.length, 4),
    le(data.length, 4),
    le(label.length, 2),
  ]);
  const local = Buffer.concat([le(0x04_03_4b_50, 4), fields, le(0, 2), label, data]);
  const central = Buffer.concat([le(0x02_01_4b_50, 4), le(20, 2), fields, Buffer.alloc(16), label]);
  return Buffer.concat([
    local,
    central,
    le(0x06_05_4b_50, 4),
    Buffer.alloc(4),
    le(1, 2),
    le(1, 2),
    le(central.length, 4),
    le(local.length, 4),
    le(0, 2),
  ]);
};

/** A tar with one regular file. */
const tarOf = (name: string, data: Buffer): Buffer => {
  const header = Buffer.alloc(TAR_BLOCK);
  header.write(name, 0);
  header.write("0000644\0", 100);
  header.write("0000000\0", 108);
  header.write("0000000\0", 116);
  header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write("00000000000\0", 136);
  header.write(" ".repeat(8), 148);
  header.write("0", 156);
  header.write("ustar\u000000", 257);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return Buffer.concat([
    header,
    data,
    Buffer.alloc((TAR_BLOCK - (data.length % TAR_BLOCK)) % TAR_BLOCK),
    Buffer.alloc(2 * TAR_BLOCK),
  ]);
};

// Built at run time so the repository holds no key-shaped literal.
const KEY_LINE = `aws_access_key_id = "${["AKIA", "Q7XJ2MZP5TWN4HVB"].join("")}"\n`;

interface ScanWorkspace {
  readonly repo: string;
  readonly tmp: string;
  readonly recordLeftovers: (entries: readonly string[]) => void;
}

const makeScanWorkspace = (): ScanWorkspace => {
  const repo = mkdtempSync(join(tmpdir(), "oss-unpack-limit-"));
  const tmp = mkdtempSync(join(tmpdir(), "oss-unpack-limit-tmp-"));
  onTestFinished(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  });
  mkdirSync(join(repo, "data"));
  mkdirSync(join(repo, "src"));
  // The key sits in the inner zip, followed by padding past the small limit.
  const inner = storedZip(
    "s.txt",
    Buffer.concat([Buffer.from(KEY_LINE), Buffer.alloc(INNER_BYTES)]),
  );
  writeFileSync(join(repo, "data/nested.tar.gz"), gzipSync(tarOf("inner.zip", inner)));
  writeFileSync(join(repo, "src/plain.txt"), KEY_LINE);
  return {
    repo,
    tmp,
    recordLeftovers: (entries) => {
      leftoversRecorder(entries);
    },
  };
};

const leftoversRecorder = vi.fn<(entries: readonly string[]) => void>();

const scan = async (archiveFileLimitBlocks?: number) => {
  const { repo, tmp, recordLeftovers } = makeScanWorkspace();
  const result = await runGitleaksScan({
    repoRoot: repo,
    configToml: buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
    trackedPaths: new Set(["data/nested.tar.gz", "src/plain.txt"]),
    tmpDir: tmp,
    ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
    ...(archiveFileLimitBlocks === undefined ? {} : { archiveFileLimitBlocks }),
    // What gitleaks leaves in its TMPDIR once it has exited.
    exec: async (file, args, options) => {
      const output = await nodeExec(file, args, options);
      const unpack = options.env.TMPDIR;
      if (unpack !== undefined) recordLeftovers(readdirSync(unpack));
      return output;
    },
  });
  return {
    result,
    get leftovers(): readonly (readonly string[])[] {
      return leftoversRecorder.mock.calls.map(([entries]) => entries);
    },
  };
};

describe.runIf(gitleaksBin !== undefined)(
  "gitleaks archive run file size limit — real binary",
  () => {
    it("over the limit the nested archive is skipped and flagged, the plain file is kept, no partial copy stays", async () => {
      // 16 blocks are 8 or 16 KiB (dash / bash), the inner zip is 64 KiB.
      const { result, leftovers } = await scan(16);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.byFile.get("src/plain.txt")?.length).toBeGreaterThan(0);
      expect(result.byFile.has("data/nested.tar.gz")).toBe(false);
      expect(result.diagnostics?.map((d) => d.code)).toEqual(["oss-gitleaks-incomplete"]);
      expect(result.diagnostics?.[0]?.message).toContain("size limit");
      expect(result.incompletePaths).toEqual(new Set(["data/nested.tar.gz"]));
      expect(leftovers).toEqual([[]]);
    });

    it("under the default limit the key inside the nested archive is found, with no note", async () => {
      const { result } = await scan();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.byFile.get("data/nested.tar.gz")?.length).toBeGreaterThan(0);
      expect(result.byFile.get("src/plain.txt")?.length).toBeGreaterThan(0);
      expect(result.diagnostics).toBeUndefined();
    });
  },
);

describe.runIf(gitleaksBin !== undefined)(
  "archives under a name that only holds the extension — real binary",
  () => {
    it.each(["pack.zipx", "backup.zip.bak"])("finds the key inside %s", async (name) => {
      const repo = mkdtempSync(join(tmpdir(), "oss-archive-name-"));
      const tmp = mkdtempSync(join(tmpdir(), "oss-archive-name-tmp-"));
      onTestFinished(() => {
        rmSync(repo, { recursive: true, force: true });
        rmSync(tmp, { recursive: true, force: true });
      });
      writeFileSync(join(repo, name), storedZip("s.txt", Buffer.from(KEY_LINE)));
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
        trackedPaths: new Set([name]),
        tmpDir: tmp,
        ...(gitleaksBin === undefined ? {} : { binaryPath: gitleaksBin.path }),
      });
      expect(result.ok && [...result.byFile.keys()]).toEqual([name]);
    });
  },
);
