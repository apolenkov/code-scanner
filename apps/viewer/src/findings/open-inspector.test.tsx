// Tests for opening findings in the dashboard inspector.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FindingsTable } from "./findings-table.js";

const finding = {
  id: "f1",
  paths: ["lib/z.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "medium",
  excerpt: "Iv…ov [11]",
  confidence: "medium",
  detectorVersion: "t@1",
} as const;

afterEach(cleanup);

describe("FindingsTable onOpenInspector", () => {
  it("opens the inspector instead of inline details", () => {
    const onOpenInspector = vi.fn();
    render(
      <FindingsTable
        groups={[{ key: "", items: [{ ...finding }] }]}
        grouped={false}
        showId={false}
        onOpenInspector={onOpenInspector}
      />,
    );
    expect(screen.queryByText("Details")).toBeNull();
    const button = screen.getByRole("button", { name: "Open in inspector" });
    fireEvent.click(button);
    expect(onOpenInspector).toHaveBeenCalledWith(
      expect.objectContaining({ id: "f1" }),
      undefined,
      button,
    );
  });
});
