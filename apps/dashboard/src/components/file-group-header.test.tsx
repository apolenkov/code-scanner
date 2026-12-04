import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makeFile, makeFinding } from "../test-utils/fixtures.js";
import { FileGroupHeader } from "./file-group-header.js";

describe("FileGroupHeader narrow layout", () => {
  it.each([
    { items: [], count: "0 findings" },
    { items: [makeFinding()], count: "1 finding" },
    {
      items: [makeFinding({ id: "f1" }), makeFinding({ id: "f2" })],
      count: "2 findings",
    },
    {
      items: [
        makeFinding({ id: "f1" }),
        makeFinding({ id: "f2" }),
        makeFinding({ id: "f3" }),
        makeFinding({ id: "f4" }),
      ],
      count: "4 findings",
    },
  ])("keeps the path, Pi status and $count readable", ({ items, count }) => {
    const path = `src/${"long-directory/".repeat(20)}file.ts`;
    render(
      <FileGroupHeader
        group={{
          key: path,
          file: makeFile({ path, piStatus: "technical-skip" }),
          items,
        }}
        openPath={null}
        setUrl={vi.fn()}
      />,
    );

    const pathButton = screen.getByRole("button", { name: path });
    expect
      .soft(pathButton.parentElement?.classList.contains("flex-wrap"))
      .toBe(true);
    for (const token of ["min-w-0", "break-all", "max-sm:w-full"]) {
      expect.soft(pathButton.classList.contains(token)).toBe(true);
    }
    expect(screen.getByText("flagged")).toBeDefined();
    expect(screen.getByText("Pi technical skip")).toBeDefined();
    const countLabel = screen.getByText(count);
    for (const token of ["shrink-0", "whitespace-nowrap"]) {
      expect.soft(countLabel.classList.contains(token)).toBe(true);
    }
  });
});
