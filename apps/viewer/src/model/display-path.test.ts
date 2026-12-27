import { expect, it } from "vitest";

import { displayPath, pathPrefixes } from "./display-path.js";

it.each([
  ["src/a.ts", "src/a.ts"],
  ["[bytes:ff]", "[bytes:ff]"],
  [".git/[bytes:abc]", ".git/[bytes:abc]"],
  [".git/[bytes:d18f2fe282acf09f9880ff]", "я/€😀\\xFF"],
  [".git/[bytes:e2822fc3a92e7473]", "\\xE2\\x82/é.ts"],
  [".git/[bytes:252f80fe]", "%/\\x80\\xFE"],
])("renders %s without replacing adjacent UTF-8", (path, label) => {
  expect(displayPath(path)).toBe(label);
});

it.each([
  ["src/a.ts", ["src", "src/a.ts"]],
  ["src/caf\\xE9/a.ts", ["src", "src/caf\\xE9", "src/caf\\xE9/a.ts"]],
  [
    ".git/[bytes:7372632f636166e92f612e7473]",
    ["src", ".git/[bytes:7372632f636166e9]", ".git/[bytes:7372632f636166e92f612e7473]"],
  ],
  // Split only full byte pairs, not a hex substring spanning two bytes.
  [".git/[bytes:a2f02f612e7473]", [".git/[bytes:a2f0]", ".git/[bytes:a2f02f612e7473]"]],
  [".git/[bytes:d18f2fff]", ["я", ".git/[bytes:d18f2fff]"]],
])("preserves canonical prefixes for %s", (path, expected) => {
  expect(pathPrefixes(path)).toEqual(expected);
});
