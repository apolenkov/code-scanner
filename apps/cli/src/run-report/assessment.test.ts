import { resolveRunOutcome } from "@codescan/core";
import { expect, it } from "vitest";

import { assessCommand } from "./assessment.js";

const empty = { checked: 0, skipped: 0, errors: 0 };
const skipped = { verdict: "skipped", reason: "binary", findingIds: [] } as const;
const clean = { verdict: "clean", findingIds: [] } as const;

it.each([
  { total: 2000, missed: 1, perStream: 1 },
  { total: 3, missed: 2, perStream: 2 },
  { total: 3, missed: 2, perStream: 1 },
])(
  "counts $missed of $total paths once for $perStream skips per stream",
  ({ total, missed, perStream }) => {
    const files = Array.from({ length: total }, (_, i) => ({
      path: String(i),
      ...(i < missed ? skipped : clean),
    }));
    const counters = { checked: total - perStream, skipped: perStream, errors: 0 };
    const result = assessCommand(["oss", "pi"], {
      files,
      coverage: { oss: counters, pi: counters, agw: empty },
      status: "completed",
    });
    expect(result).toMatchObject({
      glyph: "⊘",
      label: "Completed",
      headline: `⊘ Completed — ${String(missed)} of ${String(total)} files skipped`,
    });
  },
);

it("does not report a successful check of an empty repository", () => {
  const result = assessCommand(["oss"], {
    files: [],
    coverage: { oss: empty, pi: empty, agw: empty },
    status: "completed",
  });
  expect(result).toMatchObject({ glyph: "⊘", headline: "⊘ Skipped — 0 files skipped" });
});

it("does not multiply the number of paths when every stream skips every file", () => {
  const counters = { checked: 0, skipped: 3, errors: 0 };
  const result = resolveRunOutcome({
    status: "completed",
    totalFiles: 3,
    coverage: { oss: counters, pi: counters },
  });
  expect(result.headline).toBe("⊘ Skipped — 3 files skipped");
});
