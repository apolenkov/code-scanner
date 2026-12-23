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

interface HeaderField {
  readonly offset: number;
  readonly length: number;
}

const BLOCK_SIZE = 512;
/** Two zero blocks end an archive. */
const TERMINATOR_SIZE = 1024;
const FILE_MODE = 0o644;
const SPACE = 0x20;
const OCTAL = 8;
/** Digits of the checksum; a zero byte and a space follow them. */
const CHECKSUM_DIGITS = 6;

/** Places of the fields in a ustar header. */
const FIELDS = {
  mode: { offset: 100, length: 8 },
  uid: { offset: 108, length: 8 },
  gid: { offset: 116, length: 8 },
  size: { offset: 124, length: 12 },
  mtime: { offset: 136, length: 12 },
  checksum: { offset: 148, length: 8 },
  typeflag: { offset: 156, length: 1 },
  magic: { offset: 257, length: 6 },
  version: { offset: 263, length: 2 },
  uname: { offset: 265, length: 32 },
  gname: { offset: 297, length: 32 },
} as const satisfies Readonly<Record<string, HeaderField>>;

/** A single tar header block with a valid checksum. */
export const tarHeader = (overrides: HeaderOverrides = {}): Buffer => {
  const block = Buffer.alloc(BLOCK_SIZE);
  const text = (value: string, { offset, length }: HeaderField): void => {
    block.write(value, offset, length, "ascii");
  };
  const octal = (value: number, field: HeaderField): void => {
    text(`${value.toString(OCTAL).padStart(field.length - 1, "0")}\0`, field);
  };
  block.write("code-scanner-1.2.3/file", 0, FIELDS.mode.offset, "utf8");
  octal(FILE_MODE, FIELDS.mode);
  octal(overrides.uid ?? 0, FIELDS.uid);
  octal(overrides.gid ?? 0, FIELDS.gid);
  octal(overrides.size ?? 0, FIELDS.size);
  octal(overrides.mtime ?? 0, FIELDS.mtime);
  text(overrides.typeflag ?? "0", FIELDS.typeflag);
  text("ustar\0", FIELDS.magic);
  text("00", FIELDS.version);
  text(overrides.uname ?? "", FIELDS.uname);
  text(overrides.gname ?? "", FIELDS.gname);
  // The checksum counts its own field as spaces.
  block.fill(SPACE, FIELDS.checksum.offset, FIELDS.typeflag.offset);
  const sum = block.reduce((total, byte) => total + byte, 0);
  text(`${sum.toString(OCTAL).padStart(CHECKSUM_DIGITS, "0")}\0 `, FIELDS.checksum);
  return block;
};

/** A gzip archive holding the blocks and the mandatory zero terminator. */
export const tarArchive = (blocks: readonly Buffer[]): Buffer =>
  gzipSync(Buffer.concat([...blocks, Buffer.alloc(TERMINATOR_SIZE)]));
