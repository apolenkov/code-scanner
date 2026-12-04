import type { FileVerdict } from "@codescan/core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FilesTable } from "./files-table.js";

const file: FileVerdict = {
  path: "src/a.ts",
  verdict: "flagged",
  findingIds: ["f1"],
};

afterEach(cleanup);

describe("FilesTable", () => {
  it("exposes each file row as a named, keyboard-operable button", () => {
    const onSelect = vi.fn();
    render(
      <FilesTable files={[file]} onSelect={onSelect} selectedPath={null} />,
    );
    const button = screen.getByRole("button", { name: "src/a.ts" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledWith(file);
  });

  it("marks the selected file row as pressed", () => {
    render(
      <FilesTable files={[file]} onSelect={vi.fn()} selectedPath="src/a.ts" />,
    );
    expect(
      screen
        .getByRole("button", { name: "src/a.ts" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("names the table and scopes its column headers", () => {
    render(
      <FilesTable files={[file]} onSelect={vi.fn()} selectedPath={null} />,
    );
    expect(
      screen.getByRole("table", { name: "Files and verdicts" }),
    ).toBeDefined();
    for (const header of screen.getAllByRole("columnheader")) {
      expect(header.getAttribute("scope")).toBe("col");
    }
  });

  it("keeps the full path operable and labels Pi status and findings within each mobile row", () => {
    const skipped: FileVerdict = {
      path: `${"nested-directory/".repeat(12)}missing.ts`,
      verdict: "skipped",
      reason: "missing",
      findingIds: [],
      piStatus: "technical-skip",
      piReason: "file-excluded",
    };
    const onSelect = vi.fn();
    render(
      <FilesTable
        files={[skipped, file]}
        onSelect={onSelect}
        selectedPath={null}
      />,
    );
    const path = screen.getByRole("button", { name: skipped.path });
    const rows = screen.getAllByRole("row").slice(1);
    const skippedRow = rows.at(0);
    const flaggedRow = rows.at(1);
    if (skippedRow === undefined || flaggedRow === undefined) {
      throw new Error("file rows are missing");
    }
    expect(within(skippedRow).getByText("Pi Status:")).toBeDefined();
    expect(within(skippedRow).getByText("Pi technical skip")).toBeDefined();
    expect(within(skippedRow).getByText("Findings:")).toBeDefined();
    expect(within(skippedRow).getByText("0", { exact: true })).toBeDefined();
    expect(within(flaggedRow).getByText("Pi Status:")).toBeDefined();
    expect(within(flaggedRow).getByText("Not recorded")).toBeDefined();
    expect(within(flaggedRow).getByText("Findings:")).toBeDefined();
    expect(within(flaggedRow).getByText("1", { exact: true })).toBeDefined();
    expect(path.textContent).toBe(skipped.path);
    fireEvent.click(path);
    expect(onSelect).toHaveBeenCalledWith(skipped);
    expect(document.activeElement).toBe(path);
  });
});
