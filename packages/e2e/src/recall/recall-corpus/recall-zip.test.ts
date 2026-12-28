import { crc32 } from "node:zlib";

import { describe, expect, it } from "vitest";

import { zipStore } from "./recall-zip.js";

const entries = [
  { name: "inner/a.txt", data: Buffer.from("alpha\nbeta\n") },
  { name: "b.bin", data: Buffer.from([0, 1, 2, 255]) },
  { name: "empty", data: Buffer.alloc(0) },
];

describe("zipStore", () => {
  it("is deterministic and keeps stored data readable in the raw bytes", () => {
    const first = zipStore(entries);
    expect(zipStore(entries).equals(first)).toBe(true);
    expect(first.toString("latin1")).toContain("alpha\nbeta\n");
  });
});

it("stores a valid checksum for each actual member in both ZIP headers", () => {
  const archive = zipStore(entries);
  const endRecord = archive.length - 22;
  const directory = archive.readUInt32LE(endRecord + 16);
  expect(archive.readUInt16LE(endRecord + 10)).toBe(entries.length);
  const end = entries.reduce(
    ({ local, central }, entry) => {
      const nameBytes = archive.readUInt16LE(local + 26);
      const extraBytes = archive.readUInt16LE(local + 28);
      const length = archive.readUInt32LE(local + 18);
      const start = local + 30 + nameBytes + extraBytes;
      const actual = archive.subarray(start, start + length);
      expect(archive.subarray(local + 30, local + 30 + nameBytes).toString()).toBe(entry.name);
      expect(actual).toEqual(entry.data);
      expect(archive.readUInt32LE(local + 14)).toBe(crc32(actual));
      expect(archive.readUInt32LE(central + 16)).toBe(crc32(actual));
      expect(archive.readUInt32LE(central + 42)).toBe(local);
      const nextCentral =
        central +
        46 +
        archive.readUInt16LE(central + 28) +
        archive.readUInt16LE(central + 30) +
        archive.readUInt16LE(central + 32);
      return { local: start + length, central: nextCentral };
    },
    { local: 0, central: directory },
  );
  expect(end).toEqual({ local: directory, central: endRecord });
});
