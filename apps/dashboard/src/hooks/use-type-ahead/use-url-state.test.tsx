import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useUrlState } from "./use-url-state.js";

const testCase1 = (): void => {
  setLocation("/?scan=42&group=file");
  const { result } = renderHook(() => useUrlState());
  expect(result.current.state.scan).toBe("42");
  expect(result.current.state.group).toBe("file");
};

const testCase2 = (): void => {
  setLocation("/");
  const { result } = renderHook(() => useUrlState());
  act(() => {
    result.current.setUrl({ scan: "7" }, "push");
  });
  expect(window.location.search).toBe("?scan=7");
  expect(result.current.state.scan).toBe("7");
};

const testCase3 = (): void => {
  setLocation("/?scan=7");
  const { result } = renderHook(() => useUrlState());
  act(() => {
    result.current.setUrl({ q: "ivan" }, "replace");
  });
  expect(window.location.search).toContain("q=ivan");
  expect(window.location.search).toContain("scan=7");
};

const testCase4 = (): void => {
  setLocation("/");
  const { result } = renderHook(() => useUrlState());
  act(() => {
    result.current.setUrl({ scan: "7" }, "push");
  });
  act(() => {
    result.current.setUrl({ group: "file" }, "push");
  });
  expect(result.current.state.group).toBe("file");
  // jsdom does not traverse pushState entries deterministically; simulate
  // what the browser does on Back: location reverts, popstate fires.
  act(() => {
    window.history.replaceState({}, "", "/?scan=7");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(result.current.state.group).toBe("kind");
  expect(result.current.state.scan).toBe("7");
};

const testCase5 = (): void => {
  setLocation("/?scan=7&kind=person-name");
  const { result } = renderHook(() => useUrlState());
  act(() => {
    result.current.setUrl({ kind: null }, "push");
  });
  expect(window.location.search).toBe("?scan=7");
};

const setLocation = (url: string) => {
  window.history.replaceState({}, "", url);
};

describe("useUrlState", () => {
  it("parses the current location on mount", testCase1);

  it("pushes a new history entry on navigation", testCase2);

  it("replaces the entry for in-place edits", testCase3);

  it("re-parses on popstate (Back restores the previous view)", testCase4);

  it("clears a param by patching it to null", testCase5);
});
