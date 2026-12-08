import { expect, it, vi } from "vitest";

import { fuseFindings, normalizeFinding } from "./fusion.service.js";

const context = {
  path: "example.md",
  detector: "oss",
  reveal: false,
} as const;
const makeFinding = (startLine: number, endLine: number) =>
  normalizeFinding(
    {
      kind: "confidentiality-marker",
      excerpt: "training example",
      confidence: "low",
      detectorVersion: "1",
      span: { startLine, endLine },
    },
    context,
  );

it("retains both outer bounds for nested ranges in either input order", () => {
  const outer = makeFinding(2, 20);
  const inner = makeFinding(5, 7);
  for (const members of [
    [outer, inner],
    [inner, outer],
  ]) {
    expect(fuseFindings(members).map((item) => item.span)).toEqual([
      outer.span,
    ]);
  }
});

// One Math.min/max call over every bound throws a RangeError past about
// 125,000 findings. A list that long takes 20 s to fuse, so the test checks
// the cause on a shorter one: no call may receive the whole list.
it("merges many overlapping ranges without one call over all of them", () => {
  const members = Array.from({ length: 10_000 }, (_, index) =>
    makeFinding(index + 1, index + 2),
  );
  const spies = [vi.spyOn(Math, "min"), vi.spyOn(Math, "max")];
  let merged: ReturnType<typeof fuseFindings> = [];
  let calls: readonly (readonly unknown[])[] = [];
  try {
    merged = fuseFindings(members);
    calls = spies.flatMap((spy) => [...spy.mock.calls]);
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }

  expect(merged.map((item) => item.span)).toEqual([
    { startLine: 1, endLine: 10_001 },
  ]);
  expect(calls.every((args) => args.length < members.length)).toBe(true);
});
