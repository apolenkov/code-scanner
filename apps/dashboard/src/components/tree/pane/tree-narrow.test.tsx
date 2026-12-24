import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToolChips } from "../rows/tool-chips.js";
import { TreeToolbar } from "./toolbar/tree-toolbar.js";

const testCase1 = (): void => {
  render(
    <TreeToolbar
      openCount={0}
      folderCount={1}
      onCollapseAll={() => undefined}
      onRequestExpandAll={() => undefined}
      onExpandProblems={() => undefined}
      confirmExpand={false}
      onConfirmExpandAll={() => undefined}
      onCancelExpandAll={() => undefined}
      filter="all"
      onFilterChange={() => undefined}
      query=""
      onQueryChange={() => undefined}
    />,
  );
  const search = screen.getByRole("searchbox", { name: "Filter files" });
  expect(search.classList.contains("max-sm:basis-full")).toBe(true);
};

const testCase2 = (): void => {
  render(
    <ToolChips
      streams={{ agw: "error", pi: "error", oss: "error" }}
      errorCode="agw-auth"
      selected={["agw", "pi", "oss"]}
    />,
  );
  const group = screen.getByRole("group", { name: "tool states" });
  expect(group.classList.contains("flex-wrap")).toBe(true);
  expect(group.classList.contains("min-w-0")).toBe(true);
};

const testCase3 = (): void => {
  render(
    <ToolChips
      streams={{ agw: "error", pi: "checked", oss: "checked" }}
      errorCode="agw-auth"
      selected={["agw", "pi", "oss"]}
    />,
  );
  const group = screen.getByRole("group", { name: "tool states" });
  expect(group.children).toHaveLength(4);
  Array.from(group.children).forEach((chip) => {
    expect(chip.className).not.toContain("hidden");
  });
  expect(group.classList.contains("max-[479px]:order-last")).toBe(true);
  expect(group.classList.contains("max-[479px]:col-[3/-1]")).toBe(true);
};

/** Narrow-screen tree: the filter field drops to its own full-width row
 * and the per-file tool chips wrap instead of overflowing the row. */
describe("Tree narrow screen", () => {
  it("gives the filter field its own full-width row below sm", testCase1);

  it("lets tool chips wrap inside the row instead of overflowing", testCase2);

  it("keeps every tool chip visible below 480px and drops the group under the name", testCase3);
});
