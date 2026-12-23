import type { Dispatch, SetStateAction } from "react";
import { useEffect, useState } from "react";

import type { StreamOption } from "../../api/types.js";
import { availableOssTools, availableStreamIds } from "../../model/scan-request/scan-request.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import type { NavMode } from "../use-type-ahead/use-url-state.js";
import {
  clearAgwAuthFailed,
  loadStoredSelection,
  readAgwAuthFailure,
} from "./use-stream-memory.js";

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

type StoredSelection = ReturnType<typeof loadStoredSelection>;
type AgwFailure = ReturnType<typeof readAgwAuthFailure>;

export interface StreamDefaultsState {
  readonly deselected: readonly string[];
  readonly agwAuthFailure: AgwFailure;
}

const ossOf = (options: readonly StreamOption[] | undefined): StreamOption | undefined =>
  options?.find((option) => option.id === "oss");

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

const storedBase = (
  options: readonly StreamOption[],
  stored: StoredSelection,
): readonly string[] => {
  if (stored === undefined || stored.streams.length === 0) {
    return localDefaults(options);
  }
  // A remembered set can rot (e.g. a URL-driven unavailable id saved by
  // an older build): keep the still-available part, fall back to
  // available-only when nothing survived instead of an empty form.
  const kept = keptAvailable(stored.streams, options);
  return kept.length > 0 ? kept : localDefaults(options);
};

const defaultTools = (
  options: readonly StreamOption[],
  stored: StoredSelection,
  streams: readonly string[],
): readonly string[] => {
  if (!streams.includes("oss")) {
    return [];
  }
  const oss = ossOf(options);
  if (stored?.streams.includes("oss")) {
    return stored.ossTools.filter((tool) => availableOssTools(oss).includes(tool));
  }
  return availableOssTools(oss);
};

const defaultForEmpty = (
  options: readonly StreamOption[],
  agwBlocked: boolean,
): {
  readonly streams: readonly string[];
  readonly tools: readonly string[];
} => {
  const stored = loadStoredSelection();
  const base = storedBase(options, stored);
  const streams = agwBlocked ? base.filter((id) => id !== "agw") : base;
  return { streams, tools: defaultTools(options, stored, streams) };
};

const toolsFixNeeded = (
  kept: readonly string[],
  ossTools: readonly string[],
  oss: StreamOption | undefined,
): boolean => {
  if (!kept.includes("oss")) {
    return false;
  }
  const available = availableOssTools(oss);
  if (ossTools.length === 0) {
    return available.length > 0;
  }
  return ossTools.some((tool) => !available.includes(tool));
};

interface SyncOssArgs {
  readonly kept: readonly string[];
  readonly ossTools: readonly string[];
  readonly oss: StreamOption | undefined;
  readonly setOssTools: DefaultsDeps["setOssTools"];
}

const fixedTools = (
  ossTools: readonly string[],
  available: readonly string[],
): readonly string[] =>
  ossTools.length === 0 ? [...available] : ossTools.filter((tool) => available.includes(tool));

const syncOssTools = ({ kept, ossTools, oss, setOssTools }: SyncOssArgs): void => {
  const available = availableOssTools(oss);
  if (kept.includes("oss") && toolsFixNeeded(kept, ossTools, oss)) {
    setOssTools(fixedTools(ossTools, available));
  }
  if (!kept.includes("oss") && ossTools.length > 0) setOssTools([]);
};

interface DeselectArgs {
  readonly url: UrlState;
  readonly kept: readonly string[];
  readonly ossTools: readonly string[];
  readonly setDeselected: (ids: readonly string[]) => void;
  readonly setUrl: DefaultsDeps["setUrl"];
  readonly setOssTools: DefaultsDeps["setOssTools"];
}

const deselectAllBlocked = ({
  url,
  kept,
  ossTools,
  setDeselected,
  setUrl,
  setOssTools,
}: DeselectArgs): void => {
  setDeselected(url.streams.filter((id) => !kept.includes(id)));
  setUrl({ streams: [...kept] }, "replace");
  if (ossTools.length > 0) setOssTools([]);
};

interface CorrectArgs {
  readonly url: UrlState;
  readonly options: readonly StreamOption[];
  readonly ossTools: readonly string[];
  readonly didCorrect: string | null;
  readonly setDidCorrect: (key: string | null) => void;
  readonly setDeselected: (ids: readonly string[]) => void;
  readonly setUrl: DefaultsDeps["setUrl"];
  readonly setOssTools: DefaultsDeps["setOssTools"];
}

const correctExplicit = ({
  url,
  options,
  ossTools,
  didCorrect,
  setDidCorrect,
  setDeselected,
  setUrl,
  setOssTools,
}: CorrectArgs): void => {
  const joined = url.streams.join(",");
  const oss = ossOf(options);
  const kept = keptAvailable(url.streams, options);
  const allBlocked = kept.length === 0 && url.streams.length > 0;
  const toolsOk = !kept.includes("oss") || !toolsFixNeeded(kept, ossTools, oss);
  if (didCorrect === joined && toolsOk) return;
  setDidCorrect(joined);
  if (!allBlocked) {
    syncOssTools({ kept, ossTools, oss, setOssTools });
    return;
  }
  deselectAllBlocked({ url, kept, ossTools, setDeselected, setUrl, setOssTools });
};

const agwBlockedOf = (options: readonly StreamOption[], agwFailure: AgwFailure): boolean => {
  const agwState = options.find((option) => option.id === "agw")?.preflight?.state;
  return agwFailure !== undefined && (agwState === undefined || agwState === "unknown");
};

interface DefaultsState {
  readonly didDefault: boolean;
  readonly didCorrect: string | null;
  readonly prevOptions: readonly StreamOption[] | undefined;
}

interface EffectDeps extends DefaultsDeps {
  readonly agwFailure: AgwFailure;
  readonly state: DefaultsState;
  readonly setState: Dispatch<SetStateAction<DefaultsState>>;
  readonly setDeselected: (ids: readonly string[]) => void;
}

const usableOptions = (
  options: readonly StreamOption[] | undefined,
  url: UrlState,
): readonly StreamOption[] | null =>
  options !== undefined && url.resume === null ? options : null;

const syncOptionsIdentity = (
  deps: EffectDeps,
  options: readonly StreamOption[],
): { readonly didCorrect: string | null } => {
  // A re-check swaps the options identity: a stream that just became
  // unavailable needs the same correction an explicit URL gets, but
  // didCorrect still holds the old selection key and would skip it.
  if (deps.state.prevOptions === options) {
    return { didCorrect: deps.state.didCorrect };
  }
  deps.setState({ ...deps.state, prevOptions: options, didCorrect: null });
  return { didCorrect: null };
};

const applyExplicitSelection = (
  deps: EffectDeps,
  options: readonly StreamOption[],
  didCorrect: string | null,
): void => {
  correctExplicit({
    url: deps.url,
    options,
    ossTools: deps.ossTools,
    didCorrect,
    setDidCorrect: (next) => {
      deps.setState((current) => ({ ...current, didCorrect: next }));
    },
    setDeselected: deps.setDeselected,
    setUrl: deps.setUrl,
    setOssTools: deps.setOssTools,
  });
};

const applyEmptyDefaults = (deps: EffectDeps, options: readonly StreamOption[]): void => {
  deps.setState({ ...deps.state, didDefault: true, prevOptions: options });
  // The stored rejection is a fallback only: it blocks AGW while the
  // live check reads unknown (or predates states), never over a live ok.
  const next = defaultForEmpty(options, agwBlockedOf(options, deps.agwFailure));
  // No setDeselected here: an explicit-URL correction may have just
  // recorded "deselected: unavailable" — clearing would erase the note
  // while the fallback selection lands.
  deps.setUrl({ streams: [...next.streams] }, "replace");
  deps.setOssTools([...next.tools]);
  if (next.streams.includes("agw")) clearAgwAuthFailed();
};

const runDefaultsEffect = (deps: EffectDeps): void => {
  const options = usableOptions(deps.options, deps.url);
  if (options === null) return;
  const { didCorrect } = syncOptionsIdentity(deps, options);
  if (deps.url.streams.length > 0) {
    applyExplicitSelection(deps, options, didCorrect);
    return;
  }
  if (!deps.state.didDefault) {
    applyEmptyDefaults(deps, options);
  }
};

export const useStreamDefaults = (deps: DefaultsDeps): StreamDefaultsState => {
  const { url, setUrl, options, ossTools, setOssTools } = deps;
  const [deselected, setDeselected] = useState<readonly string[]>([]);
  const [agwFailure] = useState(readAgwAuthFailure);
  const [state, setState] = useState<DefaultsState>({
    didDefault: false,
    didCorrect: null,
    prevOptions: undefined,
  });
  useEffect(() => {
    runDefaultsEffect({
      url,
      setUrl,
      options,
      ossTools,
      setOssTools,
      agwFailure,
      state,
      setState,
      setDeselected,
    });
  }, [url, setUrl, options, ossTools, setOssTools, agwFailure, state]);
  return { deselected, agwAuthFailure: agwFailure };
};
