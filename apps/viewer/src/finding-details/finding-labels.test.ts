// Tests for finding-kind, Pi-status and stream label helpers.
import { describe, expect, it } from "vitest";

import { findingKindLabel, piStatusLabel } from "./finding-labels.js";

describe("finding kind labels", () => {
  it("names the new personal and corporate finding kinds", () => {
    expect(findingKindLabel("personal-data")).toBe("Personal data");
    expect(findingKindLabel("corporate-sensitive")).toBe("Non-public corporate information");
  });

  it("keeps all Pi coverage states explicit", () => {
    expect(piStatusLabel("checked")).toBe("Pi checked");
    expect(piStatusLabel("not-selected")).toBe("Pi not selected");
    expect(piStatusLabel("error")).toBe("Pi error");
    expect(piStatusLabel("technical-skip")).toBe("Pi technical skip");
  });
});
