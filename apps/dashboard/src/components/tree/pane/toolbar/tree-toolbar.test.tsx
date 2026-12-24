import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FailedTool, TreeFilter } from "../../../../model/files/tree/tree-visible.js";
import { TreeToolbar } from "./tree-toolbar.js";

const testCase1 = (): void => {
  const onFilterChange = vi.fn();
  const onFailedToolChange = vi.fn();
  render(
    <TreeToolbar
      {...props({
        filter: "failed-tool",
        failedTool: null,
        onFilterChange,
        onFailedToolChange,
      })}
    />,
  );
  expect(screen.getByRole("button", { name: "Failed tool" })).toBeDefined();
  fireEvent.change(screen.getByLabelText("Failed tool"), {
    target: { value: "agw" },
  });
  expect(onFailedToolChange).toHaveBeenCalledWith("agw");
};

const testCase2 = (): void => {
  render(<TreeToolbar {...props({ filter: "all" })} />);
  expect(screen.queryByLabelText("Failed tool")).toBeNull();
};

const props = (overrides: {
  readonly filter: TreeFilter;
  readonly failedTool?: FailedTool | null;
  readonly onFilterChange?: (filter: TreeFilter) => void;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
}) => ({
  openCount: 0,
  folderCount: 1,
  onCollapseAll: () => undefined,
  onRequestExpandAll: () => undefined,
  onExpandProblems: () => undefined,
  confirmExpand: false,
  onConfirmExpandAll: () => undefined,
  onCancelExpandAll: () => undefined,
  filter: overrides.filter,
  onFilterChange: overrides.onFilterChange ?? (() => undefined),
  ...(overrides.failedTool === undefined ? {} : { failedTool: overrides.failedTool }),
  ...(overrides.onFailedToolChange === undefined
    ? {}
    : { onFailedToolChange: overrides.onFailedToolChange }),
  query: "",
  onQueryChange: () => undefined,
});

describe("TreeToolbar failed-tool filter", () => {
  it("offers the Failed tool filter with a per-tool picker", testCase1);

  it("hides the picker outside the Failed tool filter", testCase2);
});
