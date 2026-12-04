import { describe, expect, it } from "vitest";

import type { CappedReader } from "./read-capped.js";
import { readCapped } from "./read-capped.js";

/** Serves `data` in reads of at most `step` bytes; counts the calls. */
const readerOf = (data: Buffer, step: number) => {
  let offset = 0;
  const reader: CappedReader & { calls: number } = {
    calls: 0,
    read: (buffer, at, length) => {
      reader.calls += 1;
      const n = data.copy(buffer, at, offset, offset + Math.min(length, step));
      offset += n;
      return Promise.resolve({ bytesRead: n });
    },
  };
  return reader;
};

describe("readCapped", () => {
  it("stops at the cap even when the source has more", async () => {
    const data = Buffer.alloc(200_000, 7);
    const out = await readCapped(readerOf(data, 1000), 150_001);
    expect(out).toHaveLength(150_001);
  });

  it("joins short reads and stops at end of file", async () => {
    const data = Buffer.from("abcdefghij");
    const reader = readerOf(data, 3);
    const out = await readCapped(reader, 100);
    expect(out.toString()).toBe("abcdefghij");
    // 4 data reads (3+3+3+1) and one 0-byte read that ends the loop.
    expect(reader.calls).toBe(5);
  });
});
