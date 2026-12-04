import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useUrlState } from "./use-url-state.js";

const setLocation = (url: string) => {
  window.history.replaceState({}, "", url);
};

describe("useUrlState", () => {
  it("parses the current location on mount", () => {
    setLocation("/?scan=42&group=file");
    const { result } = renderHook(() => useUrlState());
    expect(result.current.state.scan).toBe("42");
    expect(result.current.state.group).toBe("file");
  });

  it("pushes a new history entry on navigation", () => {
    setLocation("/");
    const { result } = renderHook(() => useUrlState());
    act(() => result.current.setUrl({ scan: "7" }, "push"));
    expect(window.location.search).toBe("?scan=7");
    expect(result.current.state.scan).toBe("7");
  });

  it("replaces the entry for in-place edits", () => {
    setLocation("/?scan=7");
    const { result } = renderHook(() => useUrlState());
    act(() => result.current.setUrl({ q: "ivan" }, "replace"));
    expect(window.location.search).toContain("q=ivan");
    expect(window.location.search).toContain("scan=7");
  });

  it("re-parses on popstate (Back restores the previous view)", () => {
    setLocation("/");
    const { result } = renderHook(() => useUrlState());
    act(() => result.current.setUrl({ scan: "7" }, "push"));
    act(() => result.current.setUrl({ group: "file" }, "push"));
    expect(result.current.state.group).toBe("file");
    // jsdom does not traverse pushState entries deterministically; simulate
    // what the browser does on Back: location reverts, popstate fires.
    act(() => {
      window.history.replaceState({}, "", "/?scan=7");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.state.group).toBe("kind");
    expect(result.current.state.scan).toBe("7");
  });

  it("clears a param by patching it to null", () => {
    setLocation("/?scan=7&kind=person-name");
    const { result } = renderHook(() => useUrlState());
    act(() => result.current.setUrl({ kind: null }, "push"));
    expect(window.location.search).toBe("?scan=7");
  });
});
