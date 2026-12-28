/** Catalog keyboard map: `/` focuses search, `g` + letter picks grouping.
 * Escape closes the file inspector except while typing in a text field. */
import type { GroupBy } from "@codescan/viewer";
import type { RefObject } from "react";
import { useEffect, useEffectEvent, useState } from "react";

import type { UrlState } from "../../model/url-state.js";
import type { NavMode } from "../common/use-url-state.js";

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

type SetUrl = (patch: Partial<UrlState>, mode: NavMode) => void;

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
    target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !==
      null);

const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number"]);

const isTextEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest('textarea, [contenteditable]:not([contenteditable="false"])') !== null ||
    (target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type)));

const isInDialog = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[role="dialog"], dialog') !== null;

const isInTreeOrCard = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[role="tree"], [data-finding-card]') !== null;

const shouldIgnore = (event: KeyboardEvent): boolean =>
  event.defaultPrevented ||
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  event.isComposing ||
  event.repeat ||
  isInDialog(event.target) ||
  isInDialog(document.activeElement) ||
  (event.key !== "Escape" && isInTreeOrCard(event.target));

const focusSearch = (search: HTMLInputElement | null): void => {
  const disclosure = search?.closest("details");
  if (disclosure !== null && disclosure !== undefined) disclosure.setAttribute("open", "");
  search?.focus();
};

interface CatalogKeysDeps {
  /** Only `url.file` is read (drawer open check) — listed in effect deps. */
  readonly drawerOpen: boolean;
  readonly setUrl: SetUrl;
  readonly searchRef: React.RefObject<HTMLInputElement | null>;
}

export interface CatalogKeysState {
  readonly enabled: boolean;
  readonly setEnabled: (next: boolean) => void;
}

interface KeyHandlerContext {
  readonly pendingPrefix: boolean;
  readonly setPendingPrefix: (pending: boolean) => void;
  readonly onEscape: (event: KeyboardEvent) => void;
  readonly setUrl: SetUrl;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly enabled: boolean;
}

type KeyRule = (event: KeyboardEvent, context: KeyHandlerContext) => boolean;

const ignoreRule: KeyRule = (event, context) => {
  if (!shouldIgnore(event)) {
    return false;
  }
  context.setPendingPrefix(false);
  return true;
};

const escapeRule: KeyRule = (event, context) => {
  if (event.key !== "Escape") {
    return false;
  }
  context.setPendingPrefix(false);
  context.onEscape(event);
  return true;
};

const editableRule: KeyRule = (event, context) => {
  if (context.enabled && !isEditable(event.target)) {
    return false;
  }
  context.setPendingPrefix(false);
  return true;
};

const slashRule: KeyRule = (event, context) => {
  if (event.key !== "/") {
    return false;
  }
  context.setPendingPrefix(false);
  event.preventDefault();
  focusSearch(context.searchRef.current);
  return true;
};

const prefixRule: KeyRule = (event, context) => {
  if (event.key.toLowerCase() !== "g") {
    return false;
  }
  context.setPendingPrefix(!context.pendingPrefix);
  return true;
};

const groupRule: KeyRule = (event, context) => {
  if (!context.pendingPrefix) {
    return false;
  }
  context.setPendingPrefix(false);
  // Case-insensitive: Caps Lock (or a layout where the letter needs Shift)
  // must not break the shortcut.
  const group = GROUP_KEYS[event.key.toLowerCase()];
  if (group === undefined) {
    return false;
  }
  event.preventDefault();
  context.setUrl({ group }, "push");
  return true;
};

const KEY_RULES: readonly KeyRule[] = [
  ignoreRule,
  escapeRule,
  editableRule,
  slashRule,
  prefixRule,
  groupRule,
];

const handleKeyDown = (event: KeyboardEvent, context: KeyHandlerContext): void => {
  KEY_RULES.find((rule) => rule(event, context));
};

const handleEscape = (event: KeyboardEvent, drawerOpen: boolean, setUrl: SetUrl): void => {
  if (isTextEditable(event.target)) return;
  if (drawerOpen) setUrl({ file: null }, "replace");
};

const usePrefixTimeout = (
  pendingPrefix: boolean,
  setPendingPrefix: (pending: boolean) => void,
): void => {
  useEffect(() => {
    if (!pendingPrefix) {
      return;
    }
    const timer = window.setTimeout(() => {
      setPendingPrefix(false);
    }, G_PREFIX_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [pendingPrefix, setPendingPrefix]);
};

interface EnabledInput {
  readonly next: boolean;
  readonly setEnabledState: (enabled: boolean) => void;
  readonly setPendingPrefix: (pending: boolean) => void;
}

const applyEnabled = ({ next, setEnabledState, setPendingPrefix }: EnabledInput): void => {
  setEnabledState(next);
  if (!next) {
    setPendingPrefix(false);
  }
  try {
    window.localStorage.setItem(SHORTCUT_STORAGE_KEY, String(next));
  } catch {
    // The current view still honors the choice when storage is unavailable.
  }
};

export const useCatalogKeys = ({
  drawerOpen,
  setUrl,
  searchRef,
}: CatalogKeysDeps): CatalogKeysState => {
  const [enabled, setEnabledState] = useState(readEnabled);
  const [pendingPrefix, setPendingPrefix] = useState(false);
  const setEnabled = (next: boolean): void => {
    applyEnabled({ next, setEnabledState, setPendingPrefix });
  };
  const onEscape = useEffectEvent((event: KeyboardEvent): void => {
    handleEscape(event, drawerOpen, setUrl);
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    handleKeyDown(event, { pendingPrefix, setPendingPrefix, onEscape, setUrl, searchRef, enabled });
  });
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  usePrefixTimeout(pendingPrefix, setPendingPrefix);
  return { enabled, setEnabled };
};
