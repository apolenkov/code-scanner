import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildFileTree, toTreeEntries } from "../../model/files/tree/file-tree.js";
import { flattenVisible } from "../../model/files/tree/tree-visible.js";
import { useTreeState } from "./use-tree-state.js";

const testCase1 = (): void => {
  const { result } = renderHook(() => useTreeState({ scanId: "s-default", root: BASIC() }));
  expect(result.current.open.has("src")).toBe(true);
  expect(result.current.openCount).toBe(1);
  expect(result.current.folderCount).toBe(1);
};

const testCase2 = (): void => {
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
  expect(JSON.parse(window.localStorage.getItem("cs.tree.s-toggle") ?? "{}")).toEqual({
    open: ["src"],
  });
};

const testCase3 = (): void => {
  const paths = Array.from({ length: 600 }, (_, index) => `d${String(index)}/f.ts`);
  const { result } = renderHook(() => useTreeState({ scanId: "s-cap", root: rootOf(paths) }));
  act(() => {
    result.current.confirmExpandAll();
  });
  const stored = JSON.parse(window.localStorage.getItem("cs.tree.s-cap") ?? "{}") as {
    open: string[];
  };
  expect(stored.open.length).toBeLessThanOrEqual(500);
};

const testCase4 = (): void => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  const { result } = renderHook(() => useTreeState({ scanId: "s-broken", root: BASIC() }));
  expect(result.current.open.has("src")).toBe(true);
  expect(() => {
    act(() => {
      result.current.toggle("src");
    });
  }).not.toThrow();
  expect(result.current.open.has("src")).toBe(false);
};

const testCase5 = (): void => {
  const { result } = renderHook(() => useTreeState({ scanId: "s-collapse", root: BASIC() }));
  act(() => {
    result.current.collapseAll();
  });
  expect(result.current.open.size).toBe(0);
  act(() => {
    result.current.expandProblems();
  });
  expect(result.current.open.has("src")).toBe(true);
};

const testCase6 = (): void => {
  const paths = Array.from({ length: 600 }, (_, index) => `d${String(index)}/f.ts`);
  const { result } = renderHook(() => useTreeState({ scanId: "s-confirm", root: rootOf(paths) }));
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
};

const testCase7 = (): void => {
  const { result } = renderHook(() => useTreeState({ scanId: "s-small", root: BASIC() }));
  act(() => {
    result.current.collapseAll();
  });
  act(() => {
    result.current.requestExpandAll();
  });
  expect(result.current.confirmExpand).toBe(false);
  expect(result.current.open.has("src")).toBe(true);
};

const testCase8 = (): void => {
  const { result } = renderHook(() => useTreeState({ scanId: "s-more", root: BASIC() }));
  expect(result.current.shown).toEqual({});
  act(() => {
    result.current.showMore("src");
  });
  expect(result.current.shown).toEqual({ src: 400 });
};

const testCase9 = (): void => {
  const { result } = renderHook(() => useTreeState({ scanId: "s-filter", root: BASIC() }));
  expect(result.current.filter).toBe("all");
  act(() => {
    result.current.setFilter("errors");
    result.current.setFocused("src/bad.ts");
  });
  expect(result.current.filter).toBe("errors");
  expect(result.current.focused).toBe("src/bad.ts");
};

const testCase10 = (): void => {
  const { result, rerender } = renderHook(({ root }) => useTreeState({ scanId: "s-late", root }), {
    initialProps: { root: rootOf([]) },
  });
  expect(result.current.openCount).toBe(0);
  rerender({ root: BASIC() });
  expect(result.current.open.has("src")).toBe(true);
  expect(result.current.openCount).toBe(1);
};

const testCase11 = (): void => {
  const first = renderHook(() => useTreeState({ scanId: "s-untouched", root: rootOf([]) }));
  expect(window.localStorage.getItem("cs.tree.s-untouched")).toBeNull();
  first.unmount();
  const second = renderHook(() => useTreeState({ scanId: "s-untouched", root: BASIC() }));
  expect(second.result.current.open.has("src")).toBe(true);
};

const testCase12 = (): void => {
  const { result, rerender } = renderHook(({ root }) => useTreeState({ scanId: "s-user", root }), {
    initialProps: { root: BASIC() },
  });
  act(() => {
    result.current.collapseAll();
  });
  rerender({ root: BASIC() });
  expect(result.current.openCount).toBe(0);
};

const testCase13 = (): void => {
  const paths = Array.from(
    { length: 201 },
    (_, index) => `data/f${String(index).padStart(3, "0")}.ts`,
  );
  const root = rootOf(paths);
  const { result } = renderHook(() => useTreeState({ scanId: "s-paged-reveal", root }));
  act(() => {
    result.current.expandAncestors("data/f200.ts");
  });
  expect(result.current.open.has("data")).toBe(true);
  const rows = flattenVisible({
    root,
    open: result.current.open,
    filter: "all",
    query: "",
    shown: result.current.shown,
  });
  expect(rows.some((row) => row.node.path === "data/f200.ts")).toBe(true);
};

const testCase14 = (): void => {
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
};

const rootOf = (paths: readonly string[], verdicts: Record<string, string> = {}) =>
  buildFileTree(
    toTreeEntries(
      paths.map((path) => ({ path, verdict: verdicts[path] ?? "clean" })),
      [],
    ),
  );

const BASIC = () => rootOf(["src/bad.ts", "src/ok.ts", "top.ts"], { "src/bad.ts": "error" });

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("useTreeState", () => {
  it("opens problem ancestors by default", testCase1);

  it("toggles folders and persists the set", testCase2);

  it("caps the persisted set at 500 entries", testCase3);

  it("works when localStorage throws", testCase4);

  it("collapses everything and re-expands problems", testCase5);

  it("asks for inline confirmation past 500 folders", testCase6);

  it("expands small trees without confirmation", testCase7);

  it("reveals the next 200 children per folder", testCase8);

  it("holds the filter and the focused path", testCase9);

  it("opens problem folders once files load after the first render", testCase10);

  it("does not persist the untouched default, so a later load still seeds problems", testCase11);

  it("keeps the user's choice after they collapse everything", testCase12);

  it("reveals a selected file past the first 200 children", testCase13);

  it("expands ancestors without dropping other folders", testCase14);
});

it("reveals the raw byte folder without opening its literal namesake", () => {
  const prefix = ".git/[bytes:7372632f636166e9]";
  const invalid = ".git/[bytes:7372632f636166e92f612e7473]";
  const literal = "src/caf\\xE9";
  const root = rootOf([literal, invalid]);
  const { result } = renderHook(() => useTreeState({ scanId: "s-byte-folder", root }));
  act(() => {
    result.current.collapseAll();
  });
  act(() => {
    result.current.expandAncestors(invalid);
  });
  expect(result.current.open.has(prefix)).toBe(true);
  expect(result.current.open.has(literal)).toBe(false);
  const rows = flattenVisible({ root, open: result.current.open, filter: "all", query: "" });
  expect(rows.map((row) => row.node.path)).toContain(invalid);
});
