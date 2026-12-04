import type { Dispatch, SetStateAction } from "react";
import { useEffect, useRef, useState } from "react";

import type { StreamOption } from "../api/types.js";
import {
  availableOssTools,
  availableStreamIds,
} from "../model/scan-request.js";
import type { UrlState } from "../model/url-state.js";
import {
  clearAgwAuthFailed,
  loadStoredSelection,
  readAgwAuthFailure,
} from "./use-stream-memory.js";
import type { NavMode } from "./use-url-state.js";

/** Default stream selection + unavailable deselect + AGW warning.
// - Explicit `?streams=` with an unavailable id is corrected once and
//   reported as `deselected` for the "deselected: unavailable" note.
// - Empty selection (no resume) falls back to the remembered set, or to
//   available-only when nothing was remembered; a remembered AGW stays
//   off while the auth-failure flag is set.
// - Every applied selection is left in the URL — the form owns it. */

interface DefaultsDeps {
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly options: readonly StreamOption[] | undefined;
  readonly ossTools: readonly string[];
  readonly setOssTools: Dispatch<SetStateAction<readonly string[]>>;
}

const ossOf = (
  options: readonly StreamOption[] | undefined,
): StreamOption | undefined => options?.find((option) => option.id === "oss");

const keptAvailable = (
  ids: readonly string[],
  options: readonly StreamOption[],
): readonly string[] => {
  const available = new Set(availableStreamIds(options));
  return ids.filter((id) => available.has(id));
};

/** External streams are opt-in (spec cli-contract): with no remembered
 * selection only the local `oss` stream is preselected. */
const localDefaults = (options: readonly StreamOption[]): string[] =>
  availableStreamIds(options).filter((id) => id === "oss");

const defaultForEmpty = (
  options: readonly StreamOption[],
  agwBlocked: boolean,
): {
  readonly streams: readonly string[];
  readonly tools: readonly string[];
} => {
  const stored = loadStoredSelection();
  // A remembered set can rot (e.g. a URL-driven unavailable id saved by
  // an older build): keep the still-available part, fall back to
  // available-only when nothing survived instead of an empty form.
  const kept =
    stored !== undefined && stored.streams.length > 0
      ? keptAvailable(stored.streams, options)
      : [];
  const base = kept.length > 0 ? kept : localDefaults(options);
  const streams = agwBlocked ? base.filter((id) => id !== "agw") : base;
  const oss = ossOf(options);
  const tools =
    stored !== undefined &&
    streams.includes("oss") &&
    stored.streams.includes("oss")
      ? stored.ossTools.filter((tool) => availableOssTools(oss).includes(tool))
      : availableOssTools(oss);
  return {
    streams,
    tools: streams.includes("oss") ? tools : [],
  };
};

const toolsFixNeeded = (
  kept: readonly string[],
  ossTools: readonly string[],
  oss: StreamOption | undefined,
): boolean =>
  kept.includes("oss") &&
  (ossTools.length === 0
    ? availableOssTools(oss).length > 0
    : ossTools.some((tool) => !availableOssTools(oss).includes(tool)));

const syncOssTools = (
  kept: readonly string[],
  ossTools: readonly string[],
  oss: StreamOption | undefined,
  setOssTools: DefaultsDeps["setOssTools"],
): void => {
  if (kept.includes("oss") && toolsFixNeeded(kept, ossTools, oss)) {
    const available = availableOssTools(oss);
    setOssTools(
      ossTools.length === 0
        ? [...available]
        : ossTools.filter((tool) => available.includes(tool)),
    );
  }
  if (!kept.includes("oss") && ossTools.length > 0) setOssTools([]);
};

const deselectAllBlocked = (
  url: UrlState,
  kept: readonly string[],
  ossTools: readonly string[],
  setDeselected: (ids: readonly string[]) => void,
  setUrl: DefaultsDeps["setUrl"],
  setOssTools: DefaultsDeps["setOssTools"],
): void => {
  setDeselected(url.streams.filter((id) => !kept.includes(id)));
  setUrl({ streams: [...kept] }, "replace");
  if (ossTools.length > 0) setOssTools([]);
};

const correctExplicit = (
  url: UrlState,
  options: readonly StreamOption[],
  ossTools: readonly string[],
  didCorrect: { current: string | null },
  setDeselected: (ids: readonly string[]) => void,
  setUrl: DefaultsDeps["setUrl"],
  setOssTools: DefaultsDeps["setOssTools"],
): void => {
  const joined = url.streams.join(",");
  const oss = ossOf(options);
  const kept = keptAvailable(url.streams, options);
  const allBlocked = kept.length === 0 && url.streams.length > 0;
  const toolsOk = !kept.includes("oss") || !toolsFixNeeded(kept, ossTools, oss);
  if (didCorrect.current === joined && toolsOk) return;
  if (!allBlocked) {
    didCorrect.current = joined;
    syncOssTools(kept, ossTools, oss, setOssTools);
    return;
  }
  didCorrect.current = joined;
  deselectAllBlocked(url, kept, ossTools, setDeselected, setUrl, setOssTools);
};

export const useStreamDefaults = (deps: DefaultsDeps) => {
  const { url, setUrl, options, ossTools, setOssTools } = deps;
  const [deselected, setDeselected] = useState<readonly string[]>([]);
  const [agwFailure] = useState(readAgwAuthFailure);
  const didDefault = useRef(false);
  const didCorrect = useRef<string | null>(null);
  const prevOptions = useRef<readonly StreamOption[] | undefined>(undefined);
  useEffect(() => {
    if (options === undefined || url.resume !== null) return;
    // A re-check swaps the options identity: a stream that just became
    // unavailable needs the same correction an explicit URL gets, but
    // didCorrect still holds the old selection key and would skip it.
    if (prevOptions.current !== options) {
      prevOptions.current = options;
      didCorrect.current = null;
    }
    if (url.streams.length > 0) {
      correctExplicit(
        url,
        options,
        ossTools,
        didCorrect,
        setDeselected,
        setUrl,
        setOssTools,
      );
      return;
    }
    if (didDefault.current) return;
    didDefault.current = true;
    // The stored rejection is a fallback only: it blocks AGW while the
    // live check reads unknown (or predates states), never over a live ok.
    const agwState = options.find((option) => option.id === "agw")?.preflight
      ?.state;
    const agwBlocked =
      agwFailure !== undefined &&
      (agwState === undefined || agwState === "unknown");
    const next = defaultForEmpty(options, agwBlocked);
    // No setDeselected here: an explicit-URL correction may have just
    // recorded "deselected: unavailable" — clearing would erase the note
    // while the fallback selection lands.
    setUrl({ streams: [...next.streams] }, "replace");
    setOssTools([...next.tools]);
    if (next.streams.includes("agw")) clearAgwAuthFailed();
  }, [options, ossTools, agwFailure, setOssTools, setUrl, url]);
  return { deselected, agwAuthFailure: agwFailure };
};
