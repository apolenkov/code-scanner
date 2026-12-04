import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useTheme } from "./use-theme.js";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

const renderTheme = (systemDark: boolean) =>
  renderHook(() => useTheme(() => systemDark));

describe("useTheme", () => {
  it("uses the system theme when storage reads throw", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const { result } = renderTheme(true);
    expect(result.current.choice).toBe("system");
    expect(result.current.effective).toBe("dark");
  });

  it("applies the theme when storage writes throw", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const { result } = renderTheme(false);
    act(() => result.current.setChoice("dark"));
    expect(result.current.effective).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
  it("keeps theme-color in step with an explicit choice", () => {
    document.head.innerHTML =
      '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f6f5f2"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#15171c">';
    const { result } = renderTheme(false);
    act(() => result.current.setChoice("dark"));
    const colors = [...document.querySelectorAll("meta[name=theme-color]")].map(
      (meta) => meta.getAttribute("content"),
    );
    expect(colors).toEqual(["#15171c", "#15171c"]);
    act(() => result.current.setChoice("system"));
    const restored = [
      ...document.querySelectorAll("meta[name=theme-color]"),
    ].map((meta) => meta.getAttribute("content"));
    expect(restored).toEqual(["#f6f5f2", "#15171c"]);
  });

  it("follows the system theme by default", () => {
    const { result } = renderTheme(true);
    expect(result.current.choice).toBe("system");
    expect(result.current.effective).toBe("dark");
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("applies an explicit override to the document and storage", () => {
    const { result } = renderTheme(true);
    act(() => result.current.setChoice("light"));
    expect(result.current.effective).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem("codescan:theme")).toBe("light");
  });

  it("restores a stored override on mount", () => {
    window.localStorage.setItem("codescan:theme", "light");
    const { result } = renderTheme(true);
    expect(result.current.choice).toBe("light");
    expect(result.current.effective).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("returning to system clears the override attribute", () => {
    const { result } = renderTheme(false);
    act(() => result.current.setChoice("dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    act(() => result.current.setChoice("system"));
    expect(result.current.effective).toBe("light");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem("codescan:theme")).toBe("system");
  });

  it("follows OS theme changes while the choice stays system", () => {
    // jsdom has no matchMedia — stub a controllable one and fire "change".
    const listeners = new Set<() => void>();
    const media = {
      matches: true,
      addEventListener: (_type: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void) => {
        listeners.delete(listener);
      },
    };
    vi.stubGlobal("matchMedia", () => media);
    const { result } = renderHook(() => useTheme());
    expect(result.current.effective).toBe("dark");
    act(() => {
      media.matches = false;
      for (const listener of listeners) {
        listener();
      }
    });
    expect(result.current.effective).toBe("light");
  });

  it("ignores OS theme changes while an explicit choice is set", () => {
    const listeners = new Set<() => void>();
    const media = {
      matches: false,
      addEventListener: (_type: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void) => {
        listeners.delete(listener);
      },
    };
    vi.stubGlobal("matchMedia", () => media);
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setChoice("dark"));
    act(() => {
      media.matches = true;
      for (const listener of listeners) {
        listener();
      }
    });
    expect(result.current.effective).toBe("dark");
  });
});
