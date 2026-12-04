import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FlaggedRatio, SeverityCounts } from "./scan-facts.js";

describe("FlaggedRatio", () => {
  it.each([
    { flagged: 0, files: 0, text: "0/0 files flagged" },
    { flagged: 1, files: 1, text: "1/1 file flagged" },
    { flagged: 0, files: 1, text: "0/1 file flagged" },
    { flagged: 1, files: 2, text: "1/2 files flagged" },
  ])(
    "names $files total file(s) with the right noun",
    ({ flagged, files, text }) => {
      render(<FlaggedRatio counts={{ findings: 0, flagged, files }} />);
      expect(screen.getByText(text)).toBeDefined();
    },
  );
});

describe("SeverityCounts zero severity buckets", () => {
  it("falls back to the total when every bucket is zero", () => {
    // A summary can report findings with all severity buckets zero (a
    // server-side rounding/aggregation gap): rendering the buckets alone
    // would show an empty cell and silently lose the count.
    render(
      <SeverityCounts
        counts={{
          findings: 7,
          flagged: 0,
          files: 3,
          bySeverity: { high: 0, medium: 0, low: 0 },
        }}
      />,
    );
    expect(screen.getByText("7 findings")).toBeDefined();
  });
});
