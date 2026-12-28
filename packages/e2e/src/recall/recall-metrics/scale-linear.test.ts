// Count actual copied work rather than elapsed time. A fourfold input grows
// linear work fourfold, but repeatedly spreading the accumulator grows ~16x.
import { describe, expect, it } from "vitest";

import { type ZipEntry, zipStore } from "../recall-corpus/recall-zip.js";

const SMALL_COUNT = 4000;
const LARGE_COUNT = 16_000;
const MAX_GROWTH = 8;

const entriesOf = (count: number): readonly ZipEntry[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `file-${String(index).padStart(5, "0")}.txt`,
    data: Buffer.from("payload\n"),
  }));

interface Work {
  slots: number;
  bytes: number;
}

// Count array iteration (including spreads), array copy lengths and bytes passed to concatenation.
// Instrument only this synchronous call, restoring every original function
// even if the zipper throws. Do not count construction of the synthetic input.
/** Count actual requested slots.
 * @yields {unknown} Each original iterator value.
 */
function* countSlots(source: Iterator<unknown>, count: () => void) {
  for (let next = source.next(); !next.done; next = source.next()) {
    count();
    yield next.value;
  }
}

const copyCounter = (count: (slots: number) => void): (() => void) => {
  const concat = Object.getOwnPropertyDescriptor(Array.prototype, "concat")
    ?.value as (typeof Array.prototype)["concat"];
  const slice = Object.getOwnPropertyDescriptor(Array.prototype, "slice")
    ?.value as (typeof Array.prototype)["slice"];
  Array.prototype.concat = new Proxy(concat, {
    apply: (target, owner: unknown, args: unknown[]) => {
      const copy = Reflect.apply(target, owner, args) as unknown[];
      count(copy.length);
      return copy;
    },
  });
  Array.prototype.slice = new Proxy(slice, {
    apply: (target, owner: unknown, args: unknown[]) => {
      const copy = Reflect.apply(target, owner, args) as unknown[];
      count(copy.length);
      return copy;
    },
  });
  return () => {
    Array.prototype.concat = concat;
    Array.prototype.slice = slice;
  };
};

const measureZip = (entries: readonly ZipEntry[]): Work => {
  const work = { slots: 0, bytes: 0 };
  const iterate = Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator)
    ?.value as (typeof Array.prototype)[typeof Symbol.iterator];
  const concat = Object.getOwnPropertyDescriptor(Buffer, "concat")?.value as typeof Buffer.concat;
  Array.prototype[Symbol.iterator] = new Proxy(iterate, {
    apply: (target, owner: unknown) =>
      countSlots(target.call(owner), () => {
        work.slots += 1;
      }),
  });
  const restoreCopies = copyCounter((slots) => {
    work.slots += slots;
  });
  Buffer.concat = (list, totalLength) => {
    work.bytes += list.reduce((sum, item) => sum + item.byteLength, 0);
    return concat(list, totalLength);
  };
  try {
    zipStore(entries);
    return work;
  } finally {
    restoreCopies();
    Array.prototype[Symbol.iterator] = iterate;
    Buffer.concat = concat;
  }
};

describe("linear scale", () => {
  it("keeps zipStore growth linear in the number of entries", () => {
    const small = measureZip(entriesOf(SMALL_COUNT));
    const large = measureZip(entriesOf(LARGE_COUNT));
    expect(small.slots).toBeGreaterThan(0);
    expect(small.bytes).toBeGreaterThan(0);
    expect(large.slots / small.slots).toBeLessThan(MAX_GROWTH);
    expect(large.bytes / small.bytes).toBeLessThan(MAX_GROWTH);
  });
});
