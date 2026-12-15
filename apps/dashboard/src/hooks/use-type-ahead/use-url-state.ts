import { useCallback, useMemo, useSyncExternalStore } from "react";

import type { UrlState } from "../../model/tools-summary/url-state.js";
import {
  parseUrlState,
  patchUrlState,
  serializeUrlState,
} from "../../model/tools-summary/url-state.js";

/** Owner of the dashboard's query string. pushState/replaceState don't emit
 * popstate, so navigations dispatch a private event that subscribers merge
 * with popstate into one "URL changed" signal. */

const URL_CHANGE_EVENT = "codescan:url-change";

export type NavMode = "push" | "replace";

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener("popstate", onChange);
  window.addEventListener(URL_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(URL_CHANGE_EVENT, onChange);
  };
};

const getSearch = (): string => window.location.search;

export const useUrlState = (): {
  readonly state: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
} => {
  // The third argument is the server snapshot React requires; this app is
  // client-only, so the same reader serves both.
  const search = useSyncExternalStore(subscribe, getSearch, getSearch);
  const state = useMemo(() => parseUrlState(search), [search]);

  const setUrl = useCallback((patch: Partial<UrlState>, mode: NavMode) => {
    const next = patchUrlState(parseUrlState(window.location.search), patch);
    const url = `${window.location.pathname}${serializeUrlState(next)}`;
    // history writes throw in a sandboxed/opaque-origin context; the panel
    // still has to work, so the state change is announced regardless.
    try {
      if (mode === "push") {
        window.history.pushState({}, "", url);
      } else {
        window.history.replaceState({}, "", url);
      }
    } catch {
      // The URL stays as it was; subscribers still re-read the current one.
    }
    window.dispatchEvent(new Event(URL_CHANGE_EVENT));
  }, []);

  return { state, setUrl };
};
