import { useEffect, useState, useSyncExternalStore } from "react";

/** System theme with a manual override persisted in localStorage (brief §6.4):
 * "system" follows prefers-color-scheme — live, via a change subscription —
 * while an explicit choice writes `data-theme` on <html>, which beats the
 * media query in index.css. */

type ThemeChoice = "system" | "light" | "dark";
type EffectiveTheme = "light" | "dark";

const THEME_STORAGE_KEY = "codescan:theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

const systemPrefersDark = (): boolean =>
  typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;

/** Change subscription for the OS scheme; a no-op where matchMedia is absent
 * (jsdom, old browsers). Module-level so useSyncExternalStore keeps one
 * stable subscription. */
const subscribeSystemTheme = (onChange: () => void): (() => void) => {
  if (typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", onChange);
  return () => {
    media.removeEventListener("change", onChange);
  };
};

const THEME_COLORS = { light: "#f6f5f2", dark: "#15171c" } as const;

const mediaScheme = (meta: HTMLMetaElement): EffectiveTheme =>
  (meta.getAttribute("media") ?? "").includes("dark") ? "dark" : "light";

/** Keep the browser chrome colour in step with a manual override; "system"
 * restores the per-scheme values that index.html declares by media query. */
const syncThemeColor = (choice: ThemeChoice): void => {
  document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]").forEach((meta) => {
    const scheme = choice === "system" ? mediaScheme(meta) : choice;
    meta.setAttribute("content", THEME_COLORS[scheme]);
  });
};

const readStoredChoice = (): ThemeChoice => {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
};

const THEME_ATTRIBUTE = "data-theme";

const applyThemeAttribute = (choice: ThemeChoice): void => {
  if (choice === "system") {
    document.documentElement.removeAttribute(THEME_ATTRIBUTE);
    return;
  }
  document.documentElement.setAttribute(THEME_ATTRIBUTE, choice);
};

const effectiveOf = (choice: ThemeChoice, systemDark: boolean): EffectiveTheme => {
  if (choice !== "system") {
    return choice;
  }
  return systemDark ? "dark" : "light";
};

export const useTheme = (
  prefersDark: () => boolean = systemPrefersDark,
): {
  readonly choice: ThemeChoice;
  readonly effective: EffectiveTheme;
  readonly setChoice: (choice: ThemeChoice) => void;
} => {
  const [choice, setChoiceState] = useState<ThemeChoice>(readStoredChoice);
  const systemDark = useSyncExternalStore(subscribeSystemTheme, prefersDark);

  useEffect(() => {
    applyThemeAttribute(choice);
    syncThemeColor(choice);
  }, [choice]);

  const setChoice = (next: ThemeChoice): void => {
    setChoiceState(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // A blocked storage backend must not prevent a theme change.
    }
  };

  const effective = effectiveOf(choice, systemDark);

  return { choice, effective, setChoice };
};
