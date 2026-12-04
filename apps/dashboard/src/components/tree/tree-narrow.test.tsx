import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToolChips } from "./tool-chips.js";
import { TreeToolbar } from "./tree-toolbar.js";

/** Narrow-screen tree: the filter field drops to its own full-width row
 * and the per-file tool chips wrap instead of overflowing the row. */
describe("Tree narrow screen", () => {
  it("gives the filter field its own full-width row below sm", () => {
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
  });

  it("lets tool chips wrap inside the row instead of overflowing", () => {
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
  });

  it("keeps every tool chip visible below 480px and drops the group under the name", () => {
    render(
      <ToolChips
        streams={{ agw: "error", pi: "checked", oss: "checked" }}
        errorCode="agw-auth"
        selected={["agw", "pi", "oss"]}
      />,
    );
    const group = screen.getByRole("group", { name: "tool states" });
    expect(group.children).toHaveLength(4);
    for (const chip of Array.from(group.children)) {
      expect(chip.className).not.toContain("hidden");
    }
    expect(group.classList.contains("max-[479px]:order-last")).toBe(true);
    expect(group.classList.contains("max-[479px]:col-[3/-1]")).toBe(true);
  });
});
