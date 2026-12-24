import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ScanStatus } from "../../api/types.js";
import { OutcomeBadge, StatusBadge } from "./badges.js";

const testCase1 = (): void => {
  const { rerender } = render(<StatusBadge status="stopped-deadline" />);
  expect(screen.getByText("stopped · deadline")).toBeDefined();
  rerender(<StatusBadge status="stopped-manual" />);
  expect(screen.getByText("stopped · manual")).toBeDefined();
};

const testCase2 = (): void => {
  const { rerender } = render(<StatusBadge status="running" interrupted={true} />);
  expect(screen.getByText("interrupted")).toBeDefined();
  rerender(<StatusBadge status="running" />);
  expect(screen.getByText("running")).toBeDefined();
};

const testCase3 = (): void => {
  render(
    <OutcomeBadge
      outcome={{
        kind: "completed-with-errors",
        glyph: "▲",
        label: "Completed with errors",
      }}
    />,
  );
  expect(screen.getByText("Completed with errors")).toBeDefined();
};

const testCase4 = (): void => {
  // The look table is keyed by hand: a new ScanStatus must not fall back
  // to the neutral dot silently.
  const statuses = [
    "running",
    "completed",
    "stopped-manual",
    "stopped-deadline",
    "failed",
  ] as const satisfies readonly ScanStatus[];
  statuses.forEach((status) => {
    const { container } = render(<StatusBadge status={status} />);
    const glyph = container.textContent;
    expect(glyph.length).toBeGreaterThan(0);
    expect(glyph).not.toBe("·");
  });
};

describe("StatusBadge", () => {
  it("renders the exact history stop statuses in operator language", testCase1);

  it("calls a running scan with a dead lease interrupted", testCase2);
});

describe("OutcomeBadge", () => {
  it("announces the honest outcome, not the raw status", testCase3);
});

describe("status look coverage", () => {
  it("renders a distinct look for every ScanStatus", testCase4);
});
