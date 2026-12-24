// Minimal zip writer for the recall corpus: stored (uncompressed) entries,
// a fixed DOS timestamp, nothing random — the same entries always give the
// same bytes (the corpus is byte-deterministic), and a planted value stays
// visible in the raw archive bytes.

import { crc32 } from "node:zlib";

export interface ZipEntry {
  readonly name: string;
  readonly data: Buffer;
}

const LOCAL_SIGNATURE = 0x04_03_4b_50;
const CENTRAL_SIGNATURE = 0x02_01_4b_50;
const END_SIGNATURE = 0x06_05_4b_50;
const VERSION_NEEDED = 20;
const METHOD_STORED = 0;
/** 1980-01-01 00:00:00 — the zero point of the DOS clock. */
const DOS_TIME = 0;
const DOS_DATE = 0x00_21;
const U32_BYTES = 4;

const u16 = (value: number): Buffer => {
  const out = Buffer.alloc(2);
  out.writeUInt16LE(value);
  return out;
};
const u32 = (value: number): Buffer => {
  const out = Buffer.alloc(U32_BYTES);
  out.writeUInt32LE(value);
  return out;
};

const fileFields = (entry: ZipEntry, name: Buffer): Buffer =>
  Buffer.concat([
    u16(VERSION_NEEDED),
    u16(0), // flags
    u16(METHOD_STORED),
    u16(DOS_TIME),
    u16(DOS_DATE),
    u32(crc32(entry.data)),
    u32(entry.data.length), // compressed size
    u32(entry.data.length), // uncompressed size
    u16(name.length),
  ]);

const centralRecord = (fields: Buffer, name: Buffer, offset: number): Buffer =>
  Buffer.concat([
    u32(CENTRAL_SIGNATURE),
    u16(VERSION_NEEDED), // version made by
    fields,
    u16(0), // extra length
    u16(0), // comment length
    u16(0), // disk number
    u16(0), // internal attributes
    u32(0), // external attributes
    u32(offset),
    name,
  ]);

interface LocalEntry {
  readonly name: Buffer;
  readonly fields: Buffer;
  readonly header: Buffer;
}

interface PlacedEntry extends LocalEntry {
  readonly offset: number;
}

const localEntryOf = (entry: ZipEntry): LocalEntry => {
  const name = Buffer.from(entry.name, "utf8");
  const fields = fileFields(entry, name);
  const header = Buffer.concat([
    u32(LOCAL_SIGNATURE),
    fields,
    u16(0), // extra length
    name,
    entry.data,
  ]);
  return { name, fields, header };
};

const placeEntries = (
  entries: readonly ZipEntry[],
): { readonly placed: readonly PlacedEntry[]; readonly size: number } => {
  // Linear pass: copying the placed array on every entry is quadratic.
  const state = { placed: [] as PlacedEntry[], size: 0 };
  entries.map(localEntryOf).forEach((entry) => {
    state.placed.push({ ...entry, offset: state.size });
    state.size += entry.header.length;
  });
  return { placed: state.placed, size: state.size };
};

export const zipStore = (entries: readonly ZipEntry[]): Buffer => {
  const { placed, size } = placeEntries(entries);
  const directory = Buffer.concat(
    placed.map((row) => centralRecord(row.fields, row.name, row.offset)),
  );
  return Buffer.concat([
    ...placed.map((row) => row.header),
    directory,
    u32(END_SIGNATURE),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(directory.length),
    u32(size),
    u16(0),
  ]);
};
