import { describe, expect, it, vi } from "vitest";

import type { CappedReader } from "./read-capped.js";
import { readCapped } from "./read-capped.js";

/** Serves `data` in reads of at most `step` bytes; counts the calls. */
const readerOf = (data: Buffer, step: number): CappedReader & { readonly calls: number } => {
  const chunks = Array.from({ length: Math.ceil(data.length / step) }, (_, index) =>
    data.subarray(index * step, (index + 1) * step),
  );
  const read = vi.fn<
    (
      ...args: readonly [buffer: Buffer, offset: number, length: number, position: number | null]
    ) => Promise<{ readonly bytesRead: number }>
  >(() => Promise.resolve({ bytesRead: 0 }));
  chunks.forEach((chunk) => {
    read.mockImplementationOnce((buffer: Buffer, at: number, length: number) =>
      Promise.resolve({
        bytesRead: chunk.copy(buffer, at, 0, Math.min(length, chunk.length)),
      }),
    );
  });
  return {
    get calls(): number {
      return read.mock.calls.length;
    },
    read,
  };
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
