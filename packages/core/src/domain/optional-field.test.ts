import { describe, expect, it } from "vitest";

import { withOptionalField } from "./optional-field.js";

describe("withOptionalField", () => {
  it("sets the key when the value is defined", () => {
    expect(withOptionalField("key", "value")).toEqual({ key: "value" });
  });

  it("omits the key when the value is undefined", () => {
    const missing = withOptionalField<"key", string>("key", undefined);
    expect(missing).toEqual({});
    expect(Object.keys(missing)).toEqual([]);
  });
});
