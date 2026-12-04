import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { formatCount } from "../model/format.js";
import { NightScale } from "./night-scale.js";

const base = {
  done: 1284,
  total: 3120,
  startedAt: Date.parse("2026-09-22T23:04:00.000Z"),
  status: "running" as const,
  now: new Date("2026-09-23T01:52:00.000Z"),
};

describe("NightScale", () => {
  it.each([
    { done: 0, total: 0, label: "/ 0 files · —" },
    { done: 0, total: 1, label: "/ 1 file · 0%" },
    { done: 1, total: 1, label: "/ 1 file · 100%" },
    { done: 1, total: 2, label: "/ 2 files · 50%" },
  ])(
    "uses the total for $label when $done files are done",
    ({ done, total, label }) => {
      render(<NightScale {...base} done={done} total={total} />);
      expect(screen.getByText(label)).toBeDefined();
      const bar = screen.getByRole("progressbar", { name: "files processed" });
      expect(bar.getAttribute("aria-valuenow")).toBe(String(done));
      expect(bar.getAttribute("aria-valuemax")).toBe(String(total));
    },
  );

  it("keeps aria-valuenow inside the range when done exceeds the plan", () => {
    render(<NightScale {...base} done={5} total={3} />);
    const bar = screen.getByRole("progressbar", { name: "files processed" });
    expect(bar.getAttribute("aria-valuenow")).toBe("5");
    expect(bar.getAttribute("aria-valuemax")).toBe("5");
  });

  it("announces counts and percent in words via aria-valuetext", () => {
    render(<NightScale {...base} done={1201} total={2762} />);
    const bar = screen.getByRole("progressbar", { name: "files processed" });
    expect(bar.getAttribute("aria-valuetext")).toBe(
      `${formatCount(1201)} of ${formatCount(2762)} files, 43 percent`,
    );
  });

  it("paints the fill with the run token", () => {
    const { container } = render(<NightScale {...base} />);
    const fill = container.querySelector(".night-scale-fill");
    expect(fill?.className).toContain("bg-run");
  });

  it("exposes a progressbar with file counts", () => {
    render(<NightScale {...base} />);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("1284");
    expect(bar.getAttribute("aria-valuemax")).toBe("3120");
    // Grouping follows the browser locale — assert with the same formatter.
    expect(
      screen.getByText(formatCount(1284).replaceAll(/\s/g, " "), {
        exact: false,
      }),
    ).toBeDefined();
  });

  it("labels the window edges with start and deadline", () => {
    render(<NightScale {...base} deadlineAt="2026-09-23T07:00:00.000Z" />);
    expect(screen.getAllByText(/deadline/)).toHaveLength(2);
    expect(screen.getByText(/started/)).toBeDefined();
  });

  it("marks a deadline-stopped scan explicitly", () => {
    render(
      <NightScale
        {...base}
        status="stopped-deadline"
        deadlineAt="2026-09-23T07:00:00.000Z"
        stoppedAt={Date.parse("2026-09-23T07:00:00.000Z")}
        stopReason="deadline"
      />,
    );
    expect(screen.getByText(/stopped .* deadline/)).toBeDefined();
  });

  it("shows an open-ended axis without a deadline", () => {
    render(<NightScale {...base} />);
    expect(screen.getByText(/no deadline/)).toBeDefined();
  });

  it("treats an unparseable deadline as absent instead of crashing", () => {
    render(<NightScale {...base} deadlineAt="not-a-date" />);
    expect(screen.getByText(/no deadline/)).toBeDefined();
  });
});
