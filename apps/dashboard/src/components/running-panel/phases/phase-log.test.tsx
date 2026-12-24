import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PhaseLog } from "./phase-log.js";

const testCase1 = (): void => {
  render(<PhaseLog phases={[{ seq: 1, name: "scan", at: 0 }]} />);
  const disclosure = screen.getByText("Activity").closest("details");
  expect(disclosure?.open).toBe(false);
  const log = screen.getByRole("region", { name: "phase log" });
  expect(log.getAttribute("tabindex")).toBe("0");
  expect(log.getAttribute("aria-live")).toBe("off");
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("log")).toBeNull();
};

const testCase2 = (): void => {
  render(
    <PhaseLog
      phases={[
        { seq: 1, name: "scan", at: 0 },
        { seq: 2, name: "scan", at: 1 },
        { seq: 3, name: "scan", at: 2 },
      ]}
    />,
  );
  expect(screen.getByText(/× 3/)).toBeDefined();
};

const testCase3 = (): void => {
  render(<PhaseLog phases={[{ seq: 1, name: "scan", at: 0 }]} />);

  // Hover alone never fires for keyboard or touch input, so the pause
  // needs a real control.
  const toggle = screen.getByRole("button", { name: /pause autoscroll/i });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");

  fireEvent.click(toggle);

  const resumed = screen.getByRole("button", { name: /resume autoscroll/i });
  expect(resumed.getAttribute("aria-pressed")).toBe("true");
};

afterEach(cleanup);

describe("PhaseLog disclosure", () => {
  it("stays closed until opened and exposes a focusable log", testCase1);

  it("renders a repeat count for tripled phases", testCase2);
});

describe("PhaseLog autoscroll pause", () => {
  it("offers an explicit pause toggle for keyboard and touch users", testCase3);
});
