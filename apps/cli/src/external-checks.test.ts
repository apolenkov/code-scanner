import type { CustomDetectorSpec } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { hasExternalCheck } from "./external-checks.js";

const http: CustomDetectorSpec = {
  id: "own-api",
  kind: "http",
  endpoint: "https://api.example.invalid/check",
  kindMap: {},
};
const command: CustomDetectorSpec = {
  id: "local-tool",
  kind: "command",
  command: "tool",
  args: [],
};

describe("hasExternalCheck", () => {
  it("is false for oss only", () => {
    expect(hasExternalCheck(["oss"], [])).toBe(false);
  });

  it.each(["agw", "pi"])("is true for the built-in %s stream", (id) => {
    expect(hasExternalCheck(["oss", id], [])).toBe(true);
  });

  it("is true only for an enabled http custom detector", () => {
    expect(hasExternalCheck(["oss", "own-api"], [http])).toBe(true);
    expect(hasExternalCheck(["oss"], [http])).toBe(false);
  });

  it("is false for a command custom detector", () => {
    expect(hasExternalCheck(["oss", "local-tool"], [command])).toBe(false);
  });
});
