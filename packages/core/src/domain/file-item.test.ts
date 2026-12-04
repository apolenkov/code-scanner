import { describe, expect, it } from "vitest";

import type { FileItem, SkipReason } from "./file-item.js";

describe("FileItem", () => {
  it("round-trips through JSON identically", () => {
    const item: FileItem = {
      path: "src/main.ts",
      absPath: "/repo/src/main.ts",
      sha256:
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      sizeBytes: 128,
      text: "const x = 1;\n",
      duplicateOf: "src/first.ts",
    };
    expect(JSON.parse(JSON.stringify(item))).toEqual(item);
  });

  it("round-trips identically without duplicateOf (exactOptionalPropertyTypes)", () => {
    const item: FileItem = {
      path: "README.md",
      absPath: "/repo/README.md",
      sha256:
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      sizeBytes: 0,
      text: "",
    };
    expect(JSON.parse(JSON.stringify(item))).toEqual(item);
  });
});

describe("SkipReason", () => {
  it("covers the spec skip causes", () => {
    const reasons: readonly SkipReason[] = [
      "binary",
      "encoding",
      "pi-not-selected",
      "size",
      "symlink",
      "submodule",
      "untracked",
    ];
    expect(reasons).toHaveLength(7);
  });
});
