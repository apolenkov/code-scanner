import { expect, it } from "vitest";

import { displayPath } from "./display-path.js";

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
