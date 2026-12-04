import type { GroupBy } from "@codescan/viewer";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";

import type { UrlState } from "../model/url-state.js";
import type { NavMode } from "./use-url-state.js";

/** Catalog keyboard map (brief §7.7): `/` focuses search, `g` + letter picks
 * the grouping, Esc closes the file drawer. Keys inside editable elements are
 * left alone, except Esc which blurs. */

export const GROUP_KEYS: Readonly<Record<string, GroupBy>> = {
  n: "none",
  f: "file",
  k: "kind",
  d: "detector",
  s: "severity",
  i: "directory",
};

const G_PREFIX_TIMEOUT_MS = 1500;
const SHORTCUT_STORAGE_KEY = "codescan:catalog-character-shortcuts";

const readEnabled = (): boolean => {
  try {
    return window.localStorage.getItem(SHORTCUT_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
};

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
    ) !== null);

const isInDialog = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('[role="dialog"], dialog') !== null;

const isInTreeOrCard = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('[role="tree"], [data-finding-card]') !== null;

const shouldIgnore = (event: KeyboardEvent): boolean =>
  event.defaultPrevented ||
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  event.isComposing ||
  event.repeat ||
  isInDialog(event.target) ||
  isInDialog(document.activeElement) ||
  isInTreeOrCard(event.target);

const focusSearch = (search: HTMLInputElement | null): void => {
  const disclosure = search?.closest("details");
  if (disclosure !== null && disclosure !== undefined) disclosure.open = true;
  search?.focus();
};

interface KeyHandlerRefs {
  readonly pendingPrefix: RefObject<boolean>;
  readonly timeoutRef: { current: number | undefined };
}

const clearPrefix = (
  pendingPrefix: RefObject<boolean>,
  timeoutRef: { current: number | undefined },
): void => {
  pendingPrefix.current = false;
  window.clearTimeout(timeoutRef.current);
};

const startPrefix = ({ pendingPrefix, timeoutRef }: KeyHandlerRefs): void => {
  pendingPrefix.current = true;
  window.clearTimeout(timeoutRef.current);
  timeoutRef.current = window.setTimeout(() => {
    pendingPrefix.current = false;
  }, G_PREFIX_TIMEOUT_MS);
};

const applyGroupShortcut = (
  event: KeyboardEvent,
  refs: KeyHandlerRefs,
  setUrl: CatalogKeysDeps["setUrl"],
): void => {
  const { pendingPrefix, timeoutRef } = refs;
  if (!pendingPrefix.current) {
    return;
  }
  clearPrefix(pendingPrefix, timeoutRef);
  // Case-insensitive: Caps Lock (or a layout where the letter needs Shift)
  // must not break the shortcut.
  const group = GROUP_KEYS[event.key.toLowerCase()];
  if (group !== undefined) {
    event.preventDefault();
    setUrl({ group }, "push");
  }
};

const handleKeyDown = (
  event: KeyboardEvent,
  onEscape: (event: KeyboardEvent) => void,
  setUrl: CatalogKeysDeps["setUrl"],
  searchRef: RefObject<HTMLInputElement | null>,
  refs: KeyHandlerRefs,
  enabled: boolean,
): void => {
  if (shouldIgnore(event)) {
    clearPrefix(refs.pendingPrefix, refs.timeoutRef);
    return;
  }
  if (event.key === "Escape") {
    clearPrefix(refs.pendingPrefix, refs.timeoutRef);
    onEscape(event);
    return;
  }
  if (!enabled || isEditable(event.target)) {
    clearPrefix(refs.pendingPrefix, refs.timeoutRef);
    return;
  }
  if (event.key === "/") {
    // A pending "g" prefix ends here too, or it would swallow the next
    // keystroke if focus moves elsewhere.
    clearPrefix(refs.pendingPrefix, refs.timeoutRef);
    event.preventDefault();
    focusSearch(searchRef.current);
    return;
  }
  if (event.key === "g") {
    if (refs.pendingPrefix.current) {
      clearPrefix(refs.pendingPrefix, refs.timeoutRef);
    } else {
      startPrefix(refs);
    }
    return;
  }
  applyGroupShortcut(event, refs, setUrl);
};

interface CatalogKeysDeps {
  /** Only `url.file` is read (drawer open check) — listed in effect deps. */
  readonly drawerOpen: boolean;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly searchRef: React.RefObject<HTMLInputElement | null>;
}

export const useCatalogKeys = ({
  drawerOpen,
  setUrl,
  searchRef,
}: CatalogKeysDeps) => {
  const [enabled, setEnabledState] = useState(readEnabled);
  const setEnabled = (next: boolean): void => {
    setEnabledState(next);
    try {
      window.localStorage.setItem(SHORTCUT_STORAGE_KEY, String(next));
    } catch {
      // The current view still honors the choice when storage is unavailable.
    }
  };
  // The pending `g` prefix is interaction state, not render state.
  const pendingPrefix = useRef(false);

  useEffect(() => {
    const timeoutRef = { current: undefined as number | undefined };
    const refs = { pendingPrefix, timeoutRef };
    const onEscape = (event: KeyboardEvent): void => {
      if (drawerOpen) {
        setUrl({ file: null }, "replace");
      } else if (
        isEditable(event.target) &&
        event.target instanceof HTMLElement
      ) {
        event.target.blur();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void =>
      handleKeyDown(event, onEscape, setUrl, searchRef, refs, enabled);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearPrefix(pendingPrefix, timeoutRef);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen, pendingPrefix, setUrl, searchRef, enabled]);
  return { enabled, setEnabled };
};
