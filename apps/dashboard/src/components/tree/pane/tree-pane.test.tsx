import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ApiFileRow } from "../../../api/types.js";
import { TreePane } from "./tree-pane.js";

const stubScrollIntoView = (scrollIntoView: ReturnType<typeof vi.fn>): (() => void) => {
  Reflect.set(Element.prototype, "scrollIntoView", scrollIntoView);
  return () => {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  };
};

const testCase1 = (): void => {
  pane();
  expect(tree()).toBeDefined();
  // Default opening is Expand problems: src open, top.ts visible.
  expect(items().map((item) => item.getAttribute("aria-level"))).toContain("2");
  expect(tabbable()).toHaveLength(1);
};

const testCase2 = (): void => {
  pane();
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(items()).toHaveLength(2);
  expect(screen.getByText("0 of 1 folder open")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Expand problems" }));
  expect(named("bad.ts")).toBeDefined();
};

const testCase3 = (): void => {
  pane();
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  const src = named("src");
  expect(src.getAttribute("aria-expanded")).toBe("false");
  expect(src.textContent).toContain("▸");
};

const testCase4 = (): void => {
  pane();
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  const src = named("src");
  expect(src.getAttribute("aria-label")).toBeNull();
  expect(within(src).getByLabelText("1 high")).toBeDefined();
};

const testCase5 = (): void => {
  pane(
    {},
    [
      file("bad.ts", "flagged"),
      file("broken.ts", "error"),
      file("skip.ts", "skipped"),
      file("ok.ts"),
    ],
    [{ paths: ["bad.ts"], severity: "low" }],
  );
  fireEvent.click(screen.getByRole("button", { name: "Problems" }));
  expect(items()).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Errors" }));
  expect(items().map((item) => item.textContent)).toEqual([expect.stringContaining("broken.ts")]);
  fireEvent.click(screen.getByRole("button", { name: "Skipped" }));
  expect(items().map((item) => item.textContent)).toEqual([expect.stringContaining("skip.ts")]);
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(items()).toHaveLength(4);
};

const testCase6 = (): void => {
  const { onQueryChange } = pane();
  const search = screen.getByRole("searchbox", { name: "Filter files" });
  expect(search.getAttribute("type")).toBe("search");
  expect(search.getAttribute("name")).toBe("tree-filter");
  expect(search.getAttribute("spellcheck")).toBe("false");
  fireEvent.change(search, { target: { value: "bad" } });
  expect(onQueryChange).toHaveBeenCalledWith("bad");
};

const testCase7 = (): void => {
  pane({ query: "bad" });
  const marks = within(tree()).getAllByText("bad");
  expect(marks.some((mark) => mark.tagName === "MARK")).toBe(true);
};

const testCase8 = (): void => {
  const { onSelect } = pane();
  fireEvent.click(screen.getByText("top.ts"));
  expect(onSelect).toHaveBeenCalledWith("top.ts");
};

const testCase9 = (): void => {
  const { onSelect } = pane();
  fireEvent.click(named("src"));
  expect(onSelect).toHaveBeenCalledWith("src");
};

const testCase10 = (): void => {
  const { onSelect } = pane();
  fireEvent.click(screen.getByRole("button", { name: "Collapse src" }));
  expect(named("src").getAttribute("aria-expanded")).toBe("false");
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Expand src" }));
  expect(named("src").getAttribute("aria-expanded")).toBe("true");
  expect(onSelect).not.toHaveBeenCalled();
};

const testCase11 = (): void => {
  pane({ scanning: true });
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
  expect(screen.getByText(/2 checked/)).toBeDefined();
  expect(named("src").textContent).toContain("◐");
};

const testCase12 = (): void => {
  pane({ selected: "top.ts" });
  const top = named("top.ts");
  expect(top.getAttribute("aria-selected")).toBe("true");
  expect(top.getAttribute("tabindex")).toBe("0");
};

const testCase13 = (): void => {
  const scrollIntoView = vi.fn();
  const restoreScroll = stubScrollIntoView(scrollIntoView);
  try {
    const scanId = `s-${crypto.randomUUID()}`;
    const onSelect = vi.fn();
    const first = [file("src/ok.ts"), file("data/other.ts")];
    const second = [...first, file("data/nested/report.ts")];
    const view = (files: readonly ApiFileRow[]) => (
      <TreePane
        scanId={scanId}
        loading={false}
        error={undefined}
        files={files}
        findings={[]}
        scanning
        query=""
        onQueryChange={vi.fn()}
        selected="data/nested/report.ts"
        onSelect={onSelect}
      />
    );
    const { rerender } = render(view(first));
    expect(screen.queryByText("report.ts")).toBeNull();
    rerender(view(second));
    expect(screen.getByText("report.ts")).toBeDefined();
  } finally {
    restoreScroll();
  }
};

const testCase14 = (): void => {
  const scanId = `s-${crypto.randomUUID()}`;
  const onSelect = vi.fn();
  const view = (files: readonly ApiFileRow[]) => (
    <TreePane
      scanId={scanId}
      loading={false}
      error={undefined}
      files={files}
      findings={[{ paths: ["src/a.ts"], severity: "high" }]}
      scanning={false}
      query=""
      onQueryChange={vi.fn()}
      selected="src/a.ts"
      onSelect={onSelect}
    />
  );
  const { rerender } = render(view([file("src/a.ts", "flagged"), file("src/b.ts")]));
  const first = tabbable()[0];
  if (first === undefined) throw new Error("no tabbable row");
  first.focus();
  expect(active().textContent).toContain("a.ts");
  fireEvent.keyDown(active(), { key: "ArrowDown" });
  expect(active().textContent).toContain("b.ts");
  rerender(view([file("src/a.ts", "flagged"), file("src/b.ts"), file("src/c.ts")]));
  const focused = named("b.ts");
  expect(active()).toBe(focused);
  expect(focused.getAttribute("tabindex")).toBe("0");
  expect(named("a.ts").getAttribute("tabindex")).toBe("-1");
};

const testCase15 = (): void => {
  const scrollIntoView = vi.fn();
  const restoreScroll = stubScrollIntoView(scrollIntoView);
  try {
    pane(
      { selected: "data/nested/report.ts" },
      [file("src/bad.ts", "flagged"), file("data/nested/report.ts"), file("top.ts")],
      [{ paths: ["src/bad.ts"], severity: "high" }],
    );
    const target = named("report.ts");
    expect(target.getAttribute("aria-selected")).toBe("true");
    expect(target.className).toMatch(/outline-accent/);
    expect(target.className).toMatch(/bg-code-hit/);
    expect(scrollIntoView).toHaveBeenCalled();
  } finally {
    restoreScroll();
  }
};

const testCase16 = (): void => {
  pane({ selected: "data/nested/report.ts" }, [file("data/nested/report.ts")]);
  expect(named("report.ts")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(screen.queryByText("report.ts")).toBeNull();
};

const testCase17 = (): void => {
  const files = Array.from({ length: 600 }, (_, index) => file(`d${String(index)}/f.ts`));
  pane({}, files);
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
  expect(screen.getByRole("button", { name: "Expand" })).toBeDefined();
  expect(items().length).toBeLessThan(610);
  fireEvent.click(screen.getByRole("button", { name: "Expand" }));
  expect(items().length).toBeGreaterThan(600);
};

const testCase18 = (): void => {
  const files = Array.from({ length: 5000 }, (_, index) =>
    file(
      `dir${String(Math.floor(index / 100))}/nested${String(index % 100)}/file${String(index)}.ts`,
    ),
  );
  pane({}, files);
  expect(items().length).toBeLessThanOrEqual(400);
};

const testCase19 = (): void => {
  pane({}, [file("src/broken.ts", "error")], [{ paths: ["src/broken.ts"], severity: "high" }]);
  // Error ancestors open by default, so the file row is visible.
  expect(screen.getByText("broken.ts")).toBeDefined();
  const folder = named("src");
  expect(within(folder).getByLabelText("1 high")).toBeDefined();
  expect(within(folder).getByLabelText("1 error")).toBeDefined();
  expect(within(folder).getByRole("img", { name: "1 high, 1 error" })).toBeDefined();
};

const testCase20 = (): void => {
  const files = Array.from({ length: 450 }, (_, index) => file(`dir/f${String(index)}.ts`));
  pane({}, files);
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
  fireEvent.click(screen.getByText("Show next 200 (250 more)"));
  fireEvent.click(screen.getByText("Show next 50 (50 more)"));
  expect(screen.queryByText(/Show next/)).toBeNull();
  expect(items()).toHaveLength(451);
};

const file = (path: string, verdict: ApiFileRow["verdict"] = "clean"): ApiFileRow => ({
  path,
  sha256: "a".repeat(64),
  verdict,
  streams: {},
});

interface FindingSeed {
  readonly paths: readonly string[];
  readonly severity: string;
}

const pane = (
  overrides: Partial<Parameters<typeof TreePane>[0]> = {},
  files: readonly ApiFileRow[] = [file("src/bad.ts", "flagged"), file("src/ok.ts"), file("top.ts")],
  findings: readonly FindingSeed[] = [{ paths: ["src/bad.ts"], severity: "high" }],
) => {
  const onSelect = vi.fn();
  const onQueryChange = vi.fn();
  const utils = render(
    <TreePane
      scanId={`s-${crypto.randomUUID()}`}
      loading={false}
      error={undefined}
      files={files}
      findings={findings}
      scanning={false}
      query=""
      onQueryChange={onQueryChange}
      selected={null}
      onSelect={onSelect}
      {...overrides}
    />,
  );
  return { onSelect, onQueryChange, ...utils };
};

const tree = () => screen.getByRole("tree", { name: "File tree" });

const items = () => within(tree()).getAllByRole("treeitem");

const tabbable = () => items().filter((item) => item.getAttribute("tabindex") === "0");

const named = (name: string): HTMLElement => {
  const row = items().find((item) => item.textContent.includes(name));
  if (row === undefined) throw new Error(`${name} not rendered`);
  return row;
};

const active = (): Element => {
  const current = document.activeElement;
  if (current === null) throw new Error("nothing focused");
  return current;
};

describe("TreePane", () => {
  it("renders a tree with exactly one tabbable row", testCase1);

  it("collapses everything and re-expands problems", testCase2);

  it("reads collapsed state without hover via chevron and aria-expanded", testCase3);

  it("shows aggregates on collapsed folders", testCase4);

  it("filters to problems, errors and skipped", testCase5);

  it("searches by name and highlights the match", testCase6);

  it("highlights query matches with mark", testCase7);

  it("selects a file on click", testCase8);

  it("selects a folder on row click for the inspector summary", testCase9);

  it("toggles folders from the chevron without selecting", testCase10);

  it("shows N checked with a scanning glyph on folders while live", testCase11);

  it("marks the selected file", testCase12);

  it("reveals a live-scan file that arrives with a later catalog update", testCase13);

  it("keeps keyboard focus across catalog updates", testCase14);

  it("reveals a selected file in a closed data folder with a visible mark", testCase15);

  it("keeps the user collapse after auto-reveal", testCase16);

  it("asks inline before expanding past 500 folders", testCase17);

  it("stays cheap on 5 000 paths", testCase18);

  it("rolls an error file finding up to every parent", testCase19);

  it("reveals the next chunk from the show-next row", testCase20);

  it("offers the failed-tool picker without explicit props and filters by tool", testCase31);
});

const testCase21 = (): void => {
  const first = focusTree();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(active().textContent).toContain("bad.ts");
  fireEvent.keyDown(active(), { key: "ArrowUp" });
  expect(active().textContent).toContain("src");
};

const testCase22 = (): void => {
  const first = focusTree();
  expect(first.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(first, { key: "ArrowLeft" });
  expect(first.getAttribute("aria-expanded")).toBe("false");
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(first.getAttribute("aria-expanded")).toBe("true");
  // Open folder + Right moves into the first child.
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(active().textContent).toContain("bad.ts");
  // Left on a file returns to the parent folder.
  fireEvent.keyDown(active(), { key: "ArrowLeft" });
  expect(active().textContent).toContain("src");
};

const testCase23 = (): void => {
  const first = focusTree();
  fireEvent.keyDown(first, { key: "End" });
  expect(active().textContent).toContain("top.ts");
  fireEvent.keyDown(active(), { key: "Home" });
  expect(active().textContent).toContain("src");
};

const testCase24 = (): void => {
  const { onSelect } = pane();
  const first = tabbable()[0];
  if (first === undefined) throw new Error("no tabbable row");
  first.focus();
  expect(first.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(first, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledWith("src");
  // Enter selects without collapsing: arrows own expand/collapse.
  expect(first.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(first, { key: " " });
  expect(onSelect).toHaveBeenCalledWith("src");
  expect(first.getAttribute("aria-expanded")).toBe("true");
};

const testCase25 = (): void => {
  const { onSelect } = pane();
  const top = named("top.ts");
  top.focus();
  fireEvent.keyDown(top, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledWith("top.ts");
};

const testCase26 = (): void => {
  pane({}, [file("a/one.ts"), file("b/two.ts"), file("c/three.ts")]);
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  const a = named("a");
  a.focus();
  fireEvent.keyDown(a, { key: "*" });
  expect(screen.getByText("one.ts")).toBeDefined();
  expect(screen.getByText("two.ts")).toBeDefined();
  expect(screen.getByText("three.ts")).toBeDefined();
};

const testCase27 = (): void => {
  const first = focusTree();
  fireEvent.keyDown(first, { key: "t" });
  expect(active().textContent).toContain("top.ts");
};

const testCase28 = (): void => {
  pane({
    scanning: true,
    plannedPaths: ["src/bad.ts", "src/ok.ts", "src/other.ts"],
  });
  // src holds 2 verdict files of 3 planned: 67%.
  expect(screen.getByText(/◐ 67%/)).toBeDefined();
};

const testCase29 = (): void => {
  pane({ scanning: true });
  expect(screen.getByText(/2 checked/)).toBeDefined();
  expect(screen.queryByText(/◐ \d+%/)).toBeNull();
};

const testCase30 = (): void => {
  pane({
    scanning: true,
    plannedPaths: ["src/bad.ts", "src/ok.ts"],
    plannedTruncated: true,
    truncated: true,
  });
  expect(screen.queryByText(/◐ \d+%/)).toBeNull();
  expect(screen.getByText(/tree limited to 20 000 files/)).toBeDefined();
};

const testCase31 = (): void => {
  pane(
    { filter: "failed-tool" },
    [
      { ...file("src/agw-bad.ts", "error"), streams: { agw: "error" } },
      { ...file("src/pi-bad.ts", "error"), streams: { pi: "error" } },
    ],
    [{ paths: ["src/agw-bad.ts"], severity: "high" }],
  );
  expect(screen.getByText("agw-bad.ts")).toBeDefined();
  expect(screen.getByText("pi-bad.ts")).toBeDefined();
  const picker = screen.getByLabelText("Failed tool");
  fireEvent.change(picker, { target: { value: "agw" } });
  expect(screen.getByText("agw-bad.ts")).toBeDefined();
  expect(screen.queryByText("pi-bad.ts")).toBeNull();
};

const focusTree = () => {
  pane();
  const first = tabbable()[0];
  if (first === undefined) throw new Error("no tabbable row");
  first.focus();
  return first;
};

describe("TreePane keyboard", () => {
  it("moves with ArrowDown and ArrowUp", testCase21);

  it("opens and closes with ArrowRight and ArrowLeft", testCase22);

  it("jumps with Home and End", testCase23);

  it("selects folders with Enter and Space", testCase24);

  it("selects files with Enter", testCase25);

  it("expands siblings with star", testCase26);

  it("finds rows by type-ahead", testCase27);

  it("shows per-folder percent while scanning when planned is known", testCase28);

  it("falls back to N checked without a plan", testCase29);

  it("hides the percent and notes the limit when truncated", testCase30);
});
