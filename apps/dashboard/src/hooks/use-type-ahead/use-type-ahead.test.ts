import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildFileTree, toTreeEntries } from "../../model/file-adapter/file-tree.js";
import { flattenVisible } from "../../model/tools-summary/tree-visible.js";
import { useTypeAhead } from "./use-type-ahead.js";

const rowsOf = () =>
  flattenVisible({
    root: buildFileTree(
      toTreeEntries(
        [
          { path: "ab-one.ts", verdict: "clean" },
          { path: "ac-two.ts", verdict: "clean" },
          { path: "ad-three.ts", verdict: "clean" },
          { path: "b-four.ts", verdict: "clean" },
        ],
        [],
      ),
    ),
    open: new Set(),
    filter: "all",
    query: "",
  });

const testCase1 = (): void => {
  vi.useFakeTimers();
  try {
    const applyHit = vi.fn();
    const { result } = renderHook(() => useTypeAhead(rowsOf(), applyHit));
    act(() => {
      result.current.advance("a", 0);
    });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    act(() => {
      result.current.advance("a", 1);
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    act(() => {
      result.current.advance("b", 2);
    });
    expect(applyHit.mock.calls.at(-1)?.[0]).toBe("ab-one.ts");
  } finally {
    vi.useRealTimers();
  }
};

const testCase2 = (): void => {
  vi.useFakeTimers();
  try {
    const applyHit = vi.fn();
    const { result } = renderHook(() => useTypeAhead(rowsOf(), applyHit));
    act(() => {
      result.current.advance("a", 0);
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    act(() => {
      result.current.advance("b", 1);
    });
    expect(applyHit.mock.calls.at(-1)?.[0]).toBe("b-four.ts");
  } finally {
    vi.useRealTimers();
  }
};

afterEach(() => {
  vi.useRealTimers();
});

describe("useTypeAhead", () => {
  it("restarts the reset timer on every key even when the needle repeats", testCase1);

  it("resets the needle after the pause", testCase2);
});
