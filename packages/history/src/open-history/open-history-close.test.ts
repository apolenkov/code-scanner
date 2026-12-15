import { describe, expect, it } from "vitest";

import { openHistory } from "../index.js";

describe("openHistory close", () => {
  it("throws when the store is closed twice", () => {
    const store = openHistory(":memory:");
    store.close();
    expect(() => {
      store.close();
    }).toThrow();
  });
});
