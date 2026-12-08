// Hand-made tar archives for the release tests: system tar cannot write the
// headers that the checks have to reject.

import { gzipSync } from "node:zlib";

interface HeaderOverrides {
  readonly uid?: number;
  readonly gid?: number;
  readonly uname?: string;
  readonly gname?: string;
  readonly typeflag?: string;
  readonly size?: number;
  readonly mtime?: number;
}

/** A single tar header block with a valid checksum. */
export const tarHeader = (overrides: HeaderOverrides = {}): Buffer => {
  const block = Buffer.alloc(512);
  const size = overrides.size ?? 0;
  block.write("code-scanner-1.2.3/file", 0, 100, "utf8");
  const octal = (value: number, offset: number, length: number): void => {
    block.write(
      `${value.toString(8).padStart(length - 1, "0")}\0`,
      offset,
      length,
      "ascii",
    );
  };
  octal(0o644, 100, 8);
  octal(overrides.uid ?? 0, 108, 8);
  octal(overrides.gid ?? 0, 116, 8);
  octal(size, 124, 12);
  octal(overrides.mtime ?? 0, 136, 12);
  block.write(overrides.typeflag ?? "0", 156, 1, "ascii");
  block.write("ustar\0", 257, 6, "ascii");
  block.write("00", 263, 2, "ascii");
  block.write(overrides.uname ?? "", 265, 32, "ascii");
  block.write(overrides.gname ?? "", 297, 32, "ascii");
  block.fill(0x20, 148, 156);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return block;
};

/** A gzip archive holding the blocks and the mandatory zero terminator. */
export const tarArchive = (blocks: readonly Buffer[]): Buffer =>
  gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
