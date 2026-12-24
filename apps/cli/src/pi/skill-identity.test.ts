import { isPinnedIdentity } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { skillBoundFingerprint } from "./skill-identity.js";

describe("skillBoundFingerprint", () => {
  it("appends a 12-hex digest of the skill texts to the operator pin", () => {
    expect(skillBoundFingerprint("gateway:route-9", ["skill body"])).toMatch(
      /^gateway:route-9\+skill\.[0-9a-f]{12}$/,
    );
  });

  it("changes when any skill text changes and is stable otherwise", () => {
    const base = skillBoundFingerprint("r1", ["a", "b"]);
    expect(skillBoundFingerprint("r1", ["a", "b"])).toBe(base);
    expect(skillBoundFingerprint("r1", ["a", "b!"])).not.toBe(base);
    expect(skillBoundFingerprint("r1", ["a"])).not.toBe(base);
  });

  it("does not let adjacent skill texts blur into each other", () => {
    expect(skillBoundFingerprint("r1", ["ab", "c"])).not.toBe(
      skillBoundFingerprint("r1", ["a", "bc"]),
    );
  });

  it.each(["unknown", "latest"])("keeps the mutable alias %s unpinned", (alias) => {
    const bound = skillBoundFingerprint(alias, ["skill body"]);
    expect(bound).toBe(alias);
    expect(isPinnedIdentity(bound)).toBe(false);
  });

  it("stays a safe 128-char identity even for the longest operator pin", () => {
    const longest = `a${"b".repeat(127)}`;
    const bound = skillBoundFingerprint(longest, ["x"]);
    expect(bound.length).toBeLessThanOrEqual(128);
    expect(bound).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/);
    expect(skillBoundFingerprint(`${longest.slice(0, 126)}c`, ["x"])).not.toBe(bound);
  });
});
