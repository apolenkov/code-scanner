import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useTheme } from "./use-theme.js";

const THEME_ATTRIBUTE = "data-theme";
const LIGHT_THEME_COLOR = "#f6f5f2";
const DARK_THEME_COLOR = "#15171c";

const testCase1 = (): void => {
  vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  const { result } = renderTheme(true);
  expect(result.current.choice).toBe("system");
  expect(result.current.effective).toBe("dark");
};

const testCase2 = (): void => {
  vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  const { result } = renderTheme(false);
  act(() => {
    result.current.setChoice("dark");
  });
  expect(result.current.effective).toBe("dark");
  expect(document.documentElement.dataset.theme).toBe("dark");
};

const addThemeMeta = (media: string, content: string): void => {
  const meta = document.createElement("meta");
  meta.setAttribute("name", "theme-color");
  meta.setAttribute("media", media);
  meta.setAttribute("content", content);
  document.head.append(meta);
};

const testCase3 = (): void => {
  addThemeMeta("(prefers-color-scheme: light)", LIGHT_THEME_COLOR);
  addThemeMeta("(prefers-color-scheme: dark)", DARK_THEME_COLOR);
  const { result } = renderTheme(false);
  act(() => {
    result.current.setChoice("dark");
  });
  const colors = [...document.querySelectorAll("meta[name=theme-color]")].map((meta) =>
    meta.getAttribute("content"),
  );
  expect(colors).toEqual([DARK_THEME_COLOR, DARK_THEME_COLOR]);
  act(() => {
    result.current.setChoice("system");
  });
  const restored = [...document.querySelectorAll("meta[name=theme-color]")].map((meta) =>
    meta.getAttribute("content"),
  );
  expect(restored).toEqual([LIGHT_THEME_COLOR, DARK_THEME_COLOR]);
};

const testCase4 = (): void => {
  const { result } = renderTheme(true);
  expect(result.current.choice).toBe("system");
  expect(result.current.effective).toBe("dark");
  expect(document.documentElement.dataset.theme).toBeUndefined();
};

const testCase5 = (): void => {
  const { result } = renderTheme(true);
  act(() => {
    result.current.setChoice("light");
  });
  expect(result.current.effective).toBe("light");
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(window.localStorage.getItem("codescan:theme")).toBe("light");
};

const testCase6 = (): void => {
  window.localStorage.setItem("codescan:theme", "light");
  const { result } = renderTheme(true);
  expect(result.current.choice).toBe("light");
  expect(result.current.effective).toBe("light");
  expect(document.documentElement.dataset.theme).toBe("light");
};

const testCase7 = (): void => {
  const { result } = renderTheme(false);
  act(() => {
    result.current.setChoice("dark");
  });
  expect(document.documentElement.dataset.theme).toBe("dark");
  act(() => {
    result.current.setChoice("system");
  });
  expect(result.current.effective).toBe("light");
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(window.localStorage.getItem("codescan:theme")).toBe("system");
};

const stubMedia = (
  initial: boolean,
): {
  readonly setMatches: (next: boolean) => void;
  readonly fire: () => void;
} => {
  const matches = vi.fn(() => initial);
  const added = vi.fn<(type: string, listener: () => void) => void>();
  const media = {
    get matches() {
      return matches();
    },
    addEventListener: added,
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => media);
  return {
    setMatches: (next: boolean) => {
      matches.mockReturnValue(next);
    },
    fire: () => {
      added.mock.calls.forEach(([, listener]) => {
        listener();
      });
    },
  };
};

const testCase8 = (): void => {
  const control = stubMedia(true);
  const { result } = renderHook(() => useTheme());
  expect(result.current.effective).toBe("dark");
  act(() => {
    control.setMatches(false);
    control.fire();
  });
  expect(result.current.effective).toBe("light");
};

const testCase9 = (): void => {
  const control = stubMedia(false);
  const { result } = renderHook(() => useTheme());
  act(() => {
    result.current.setChoice("dark");
  });
  act(() => {
    control.setMatches(true);
    control.fire();
  });
  expect(result.current.effective).toBe("dark");
};

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  vi.unstubAllGlobals();
});

const renderTheme = (systemDark: boolean) => renderHook(() => useTheme(() => systemDark));

describe("useTheme", () => {
  it("uses the system theme when storage reads throw", testCase1);

  it("applies the theme when storage writes throw", testCase2);
  it("keeps theme-color in step with an explicit choice", testCase3);

  it("follows the system theme by default", testCase4);

  it("applies an explicit override to the document and storage", testCase5);

  it("restores a stored override on mount", testCase6);

  it("returning to system clears the override attribute", testCase7);

  it("follows OS theme changes while the choice stays system", testCase8);

  it("ignores OS theme changes while an explicit choice is set", testCase9);
});
