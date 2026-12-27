// Tests for the files table.
import type { FileVerdict } from "@codescan/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FilesTable } from "./files-table.js";

const file: FileVerdict = {
  path: "src/a.ts",
  verdict: "flagged",
  findingIds: ["f1"],
};

afterEach(cleanup);

const exposesFileRow = (): void => {
  const onSelect = vi.fn();
  render(<FilesTable files={[file]} onSelect={onSelect} selectedPath={null} />);
  const button = screen.getByRole("button", { name: "src/a.ts" });
  expect(button.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(button);
  expect(onSelect).toHaveBeenCalledWith(file);
};

const marksSelectedRow = (): void => {
  render(<FilesTable files={[file]} onSelect={vi.fn()} selectedPath="src/a.ts" />);
  expect(screen.getByRole("button", { name: "src/a.ts" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
};

const namesTableHeaders = (): void => {
  render(<FilesTable files={[file]} onSelect={vi.fn()} selectedPath={null} />);
  expect(screen.getByRole("table", { name: "Files and verdicts" })).toBeDefined();
  screen.getAllByRole("columnheader").forEach((header) => {
    expect(header.getAttribute("scope")).toBe("col");
  });
};

const renderSkippedFiles = () => {
  const skipped: FileVerdict = {
    path: `${"nested-directory/".repeat(12)}missing.ts`,
    verdict: "skipped",
    reason: "missing",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "file-excluded",
  };
  const onSelect = vi.fn();
  render(<FilesTable files={[skipped, file]} onSelect={onSelect} selectedPath={null} />);
  return { skipped, onSelect };
};

const labelsMobileRows = (): void => {
  const { skipped, onSelect } = renderSkippedFiles();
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
};

describe("FilesTable", () => {
  it("exposes each file row as a named, keyboard-operable button", exposesFileRow);

  it("marks the selected file row as pressed", marksSelectedRow);

  it("names the table and scopes its column headers", namesTableHeaders);

  it(
    "keeps the full path operable and labels Pi status and findings within each mobile row",
    labelsMobileRows,
  );
});

it("shows the original folder and selects the unchanged byte key", () => {
  const raw = { ...file, path: ".git/[bytes:7372632f636166e92e7473]" };
  const onSelect = vi.fn();
  render(<FilesTable files={[raw]} onSelect={onSelect} selectedPath={raw.path} />);
  const button = screen.getByRole("button", { name: "src/caf\\xE9.ts" });
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("src")).toBeDefined();
  fireEvent.click(button);
  expect(onSelect).toHaveBeenCalledWith(raw);
});
