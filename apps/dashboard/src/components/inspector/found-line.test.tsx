import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FoundLine } from "./found-line.js";

const finding = {
  id: "abc123",
  paths: ["apps/cli/src/ui-run.ts"],
  kind: "person-name",
  detectors: ["pi"],
  severity: "low",
  span: { startLine: 12, endLine: 12 },
  excerpt: "Во…рь [12]",
  confidence: "high",
  detectorVersion: "1.4",
} as const;

describe("FoundLine", () => {
  it("shows the mask before the context loads", () => {
    render(<FoundLine finding={{ ...finding }} value={null} loaded={false} />);
    expect(screen.getByText(/Во…рь/)).toBeDefined();
    expect(screen.getByText(/12 characters/)).toBeDefined();
    expect(screen.queryByText(/read from your repository/)).toBeNull();
  });

  it("shows the value after a unique load", () => {
    render(
      <FoundLine finding={{ ...finding }} value="Водород" loaded={true} />,
    );
    expect(screen.getByText("Водород").tagName).toBe("CODE");
    expect(screen.getByText(/read from your repository/)).toBeDefined();
    expect(screen.queryByText(/Во…рь/)).toBeNull();
  });

  it("keeps the mask with a hint when the value is not isolated", () => {
    render(<FoundLine finding={{ ...finding }} value={null} loaded={true} />);
    expect(screen.getByText(/Во…рь/)).toBeDefined();
    expect(screen.getByText(/exact value not isolated/)).toBeDefined();
  });

  it("keeps short values hidden after load", () => {
    render(
      <FoundLine
        finding={{ ...finding, excerpt: "…" }}
        value="x"
        loaded={true}
      />,
    );
    expect(screen.getByText(/short value, fully hidden/)).toBeDefined();
    expect(screen.queryByText(/read from your repository/)).toBeNull();
  });
});
