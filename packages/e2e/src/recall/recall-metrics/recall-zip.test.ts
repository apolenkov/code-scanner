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
