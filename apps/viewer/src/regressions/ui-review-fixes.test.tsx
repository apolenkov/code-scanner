// Regression tests for viewer review fixes around grouping counts.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { FindingsPane } from "../findings/panes.js";
import type { ReportData } from "../model/model.js";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("findings count when grouped by file", () => {
  it("counts a multi-path finding once", () => {
    const report: ReportData = {
      schemaVersion: 1,
      findings: [
        {
          id: "f1",
          kind: "credential-secret",
          severity: "high",
          confidence: "high",
          paths: ["src/a.ts", "src/b.ts"],
          excerpt: "masked",
          detectors: ["oss"],
          detectorVersion: "test@1",
        },
      ],
      files: [
        { path: "src/a.ts", verdict: "flagged", findingIds: ["f1"] },
        { path: "src/b.ts", verdict: "flagged", findingIds: ["f1"] },
      ],
    };
    render(<FindingsPane report={report} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Group" }), {
      target: { value: "file" },
    });
    expect(screen.getByRole("status").textContent).toBe("1 of 1 finding shown");
  });
});
