import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildFileTree, toTreeEntries } from "../model/file-tree.js";
import { flattenVisible } from "../model/tree-visible.js";
import { useTreeState } from "./use-tree-state.js";

const rootOf = (
  paths: readonly string[],
  verdicts: Record<string, string> = {},
) =>
  buildFileTree(
    toTreeEntries(
      paths.map((path) => ({ path, verdict: verdicts[path] ?? "clean" })),
      [],
    ),
  );

const BASIC = () =>
  rootOf(["src/bad.ts", "src/ok.ts", "top.ts"], { "src/bad.ts": "error" });

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("useTreeState", () => {
  it("opens problem ancestors by default", () => {
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-default", root: BASIC() }),
    );
    expect(result.current.open.has("src")).toBe(true);
    expect(result.current.openCount).toBe(1);
    expect(result.current.folderCount).toBe(1);
  });

  it("toggles folders and persists the set", () => {
    const { result, rerender } = renderHook(
      ({ root }) => useTreeState({ scanId: "s-toggle", root }),
      { initialProps: { root: BASIC() } },
    );
    act(() => {
      result.current.toggle("src");
    });
    expect(result.current.open.has("src")).toBe(false);
    act(() => {
      result.current.toggle("src");
    });
    expect(result.current.open.has("src")).toBe(true);
    rerender({ root: BASIC() });
    expect(
      JSON.parse(window.localStorage.getItem("cs.tree.s-toggle") ?? "{}"),
    ).toEqual({ open: ["src"] });
  });

  it("caps the persisted set at 500 entries", () => {
    const paths = Array.from({ length: 600 }, (_, index) => `d${index}/f.ts`);
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-cap", root: rootOf(paths) }),
    );
    act(() => {
      result.current.confirmExpandAll();
    });
    const stored = JSON.parse(
      window.localStorage.getItem("cs.tree.s-cap") ?? "{}",
    ) as { open: string[] };
    expect(stored.open.length).toBeLessThanOrEqual(500);
  });

  it("works when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-broken", root: BASIC() }),
    );
    expect(result.current.open.has("src")).toBe(true);
    expect(() =>
      act(() => {
        result.current.toggle("src");
      }),
    ).not.toThrow();
    expect(result.current.open.has("src")).toBe(false);
  });

  it("collapses everything and re-expands problems", () => {
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-collapse", root: BASIC() }),
    );
    act(() => {
      result.current.collapseAll();
    });
    expect(result.current.open.size).toBe(0);
    act(() => {
      result.current.expandProblems();
    });
    expect(result.current.open.has("src")).toBe(true);
  });

  it("asks for inline confirmation past 500 folders", () => {
    const paths = Array.from({ length: 600 }, (_, index) => `d${index}/f.ts`);
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-confirm", root: rootOf(paths) }),
    );
    act(() => {
      result.current.requestExpandAll();
    });
    expect(result.current.confirmExpand).toBe(true);
    expect(result.current.open.size).toBe(0);
    act(() => {
      result.current.confirmExpandAll();
    });
    expect(result.current.confirmExpand).toBe(false);
    expect(result.current.open.size).toBe(600);
  });

  it("expands small trees without confirmation", () => {
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-small", root: BASIC() }),
    );
    act(() => {
      result.current.collapseAll();
    });
    act(() => {
      result.current.requestExpandAll();
    });
    expect(result.current.confirmExpand).toBe(false);
    expect(result.current.open.has("src")).toBe(true);
  });

  it("reveals the next 200 children per folder", () => {
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-more", root: BASIC() }),
    );
    expect(result.current.shown).toEqual({});
    act(() => {
      result.current.showMore("src");
    });
    expect(result.current.shown).toEqual({ src: 400 });
  });

  it("holds the filter and the focused path", () => {
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-filter", root: BASIC() }),
    );
    expect(result.current.filter).toBe("all");
    act(() => {
      result.current.setFilter("errors");
      result.current.setFocused("src/bad.ts");
    });
    expect(result.current.filter).toBe("errors");
    expect(result.current.focused).toBe("src/bad.ts");
  });

  it("opens problem folders once files load after the first render", () => {
    const { result, rerender } = renderHook(
      ({ root }) => useTreeState({ scanId: "s-late", root }),
      { initialProps: { root: rootOf([]) } },
    );
    expect(result.current.openCount).toBe(0);
    rerender({ root: BASIC() });
    expect(result.current.open.has("src")).toBe(true);
    expect(result.current.openCount).toBe(1);
  });

  it("does not persist the untouched default, so a later load still seeds problems", () => {
    const first = renderHook(() =>
      useTreeState({ scanId: "s-untouched", root: rootOf([]) }),
    );
    expect(window.localStorage.getItem("cs.tree.s-untouched")).toBeNull();
    first.unmount();
    const second = renderHook(() =>
      useTreeState({ scanId: "s-untouched", root: BASIC() }),
    );
    expect(second.result.current.open.has("src")).toBe(true);
  });

  it("keeps the user's choice after they collapse everything", () => {
    const { result, rerender } = renderHook(
      ({ root }) => useTreeState({ scanId: "s-user", root }),
      { initialProps: { root: BASIC() } },
    );
    act(() => {
      result.current.collapseAll();
    });
    rerender({ root: BASIC() });
    expect(result.current.openCount).toBe(0);
  });

  it("reveals a selected file past the first 200 children", () => {
    const paths = Array.from(
      { length: 201 },
      (_, index) => `data/f${String(index).padStart(3, "0")}.ts`,
    );
    const root = rootOf(paths);
    const { result } = renderHook(() =>
      useTreeState({ scanId: "s-paged-reveal", root }),
    );
    act(() => {
      result.current.expandAncestors("data/f200.ts");
    });
    expect(result.current.open.has("data")).toBe(true);
    const rows = flattenVisible(
      root,
      result.current.open,
      "all",
      "",
      result.current.shown,
    );
    expect(rows.some((row) => row.node.path === "data/f200.ts")).toBe(true);
  });

  it("expands ancestors without dropping other folders", () => {
    const { result } = renderHook(() =>
      useTreeState({
        scanId: "s-ancestors",
        root: rootOf(["src/bad.ts", "data/top.ts", "data/nested/report.ts"]),
      }),
    );
    act(() => {
      result.current.collapseAll();
    });
    act(() => {
      result.current.expandAncestors("data/nested/report.ts");
    });
    expect(result.current.open.has("data")).toBe(true);
    expect(result.current.open.has("data/nested")).toBe(true);
    act(() => {
      result.current.toggle("src");
    });
    act(() => {
      result.current.expandAncestors("data/nested/report.ts");
    });
    expect(result.current.open.has("src")).toBe(true);
    expect(result.current.open.has("data")).toBe(true);
  });
});
