import { describe, expect, it } from "vitest";

import { ArgsError } from "./args-error.js";

describe("defineErrorType callable factory", () => {
  it("builds an error when called without new", () => {
    const error = ArgsError("called without new");
    expect(error).toBeInstanceOf(ArgsError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ArgsError");
    expect(error.message).toBe("called without new");
  });
});
