import { describe, expect, it } from "vitest";

import { baselineKeysOf, suppressedFindings } from "./baseline.js";

// The domain only joins the parts; the keyed hash is injected (the CLI owns
// the HMAC secret), so a transparent stand-in shows exactly what is hashed.
const digest = (message: string): string => `d(${message})`;

const finding = {
  kind: "person-name",
  paths: ["src/a.ts", "src/b.ts"],
  excerpt: "{{PERSON:1}}",
} as const;

describe("baselineKeysOf", () => {
  it("digests kind NUL path NUL excerpt for every path of the group", () => {
    expect(baselineKeysOf(finding, digest)).toEqual([
      "d(person-name\0src/a.ts\0{{PERSON:1}})",
      "d(person-name\0src/b.ts\0{{PERSON:1}})",
    ]);
  });

  it("digests every key through the injected function", () => {
    const other = (message: string): string => `other(${message})`;
    expect(baselineKeysOf(finding, other)[0]).toBe(
      "other(person-name\0src/a.ts\0{{PERSON:1}})",
    );
  });

  it("ignores the line, so a shift of the finding keeps its keys", () => {
    const shifted = { ...finding, span: { startLine: 90, endLine: 90 } };
    expect(baselineKeysOf(shifted, digest)).toEqual(
      baselineKeysOf(finding, digest),
    );
  });

  it("changes with the kind, the path and the excerpt", () => {
    const base = baselineKeysOf(finding, digest)[0];
    expect(
      baselineKeysOf({ ...finding, kind: "personal-data" }, digest)[0],
    ).not.toBe(base);
    expect(
      baselineKeysOf({ ...finding, paths: ["src/z.ts"] }, digest)[0],
    ).not.toBe(base);
    expect(
      baselineKeysOf({ ...finding, excerpt: "{{PERSON:2}}" }, digest)[0],
    ).not.toBe(base);
  });
});

describe("suppressedFindings", () => {
  const keys = baselineKeysOf(finding, digest);
  const once = (list: readonly string[]): ReadonlyMap<string, number> =>
    new Map(list.map((key) => [key, 1]));

  it("covers a finding only when the key of every path is accepted", () => {
    expect([...suppressedFindings([finding], once(keys), digest)]).toEqual([0]);
    expect(
      suppressedFindings([finding], once(keys.slice(0, 1)), digest).size,
    ).toBe(0);
    expect(suppressedFindings([finding], new Map(), digest).size).toBe(0);
  });

  it("never covers a finding without paths", () => {
    expect(
      suppressedFindings([{ ...finding, paths: [] }], once(keys), digest).size,
    ).toBe(0);
  });

  it("spends one occurrence per covered finding", () => {
    const single = { ...finding, paths: ["src/a.ts"] };
    const accepted = new Map([[baselineKeysOf(single, digest)[0] ?? "", 2]]);
    expect([
      ...suppressedFindings([single, single, single], accepted, digest),
    ]).toEqual([0, 1]);
  });

  it("spends nothing for a group that is only partly accepted", () => {
    const single = { ...finding, paths: ["src/a.ts"] };
    const accepted = once(keys.slice(0, 1));
    // The group (a, b) fails on b and must leave the key of a for the next one.
    expect([
      ...suppressedFindings([finding, single], accepted, digest),
    ]).toEqual([1]);
  });
});
