// Tests for one findings-table row.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ViewerFinding } from "../../model/model.js";
import { FindingRow } from "./finding-row.js";

const finding: ViewerFinding = {
  id: "f1",
  paths: ["docs/CONTEXT.md"],
  kind: "person-name",
  detectors: ["pi"],
  severity: "low",
  span: { startLine: 433, endLine: 433 },
  excerpt: "Ба…В. [13]",
  confidence: "low",
  detectorVersion: "pi@1",
};

describe("FindingRow", () => {
  it("orders kind, location, mask and stream with a bold file:line", () => {
    render(
      <table>
        <tbody>
          <FindingRow finding={finding} showId={false} excerptMode="masked" />
        </tbody>
      </table>,
    );
    const kind = screen.getAllByText("Person name")[0];
    const location = screen.getByText("CONTEXT.md:433");
    const mask = screen.getByText("Ба…В. [13]");
    const stream = screen.getAllByText("Pi")[0];
    if (kind === undefined || stream === undefined) {
      throw new Error("finding row cells missing");
    }
    expect(kind.compareDocumentPosition(location) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(location.compareDocumentPosition(mask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mask.compareDocumentPosition(stream) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(location.tagName).toBe("STRONG");
    expect(screen.getAllByText("low").length).toBeGreaterThan(0);
  });
});
