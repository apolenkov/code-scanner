/** Last stream selection + AGW auth-failure flag in localStorage.
// Every access is try/catch: private mode or no storage never breaks
// the form — it falls back to available-only defaults. */

interface StoredSelection {
  readonly streams: readonly string[];
  readonly ossTools: readonly string[];
}

const SELECTION_KEY = "codescan.streams.selection.v1";
const AGW_AUTH_KEY = "codescan.agwAuthFailed.v1";

const storageOf = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

export const loadStoredSelection = (): StoredSelection | undefined => {
  try {
    const raw = storageOf()?.getItem(SELECTION_KEY);
    if (raw === undefined || raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !isStringList((parsed as { streams?: unknown }).streams)
    ) {
      return undefined;
    }
    const { streams } = parsed as { streams: readonly string[] };
    const ossTools = (parsed as { ossTools?: unknown }).ossTools;
    return {
      streams,
      ossTools: isStringList(ossTools) ? ossTools : [],
    };
  } catch {
    return undefined;
  }
};

export const saveStoredSelection = (selection: StoredSelection): void => {
  try {
    storageOf()?.setItem(
      SELECTION_KEY,
      JSON.stringify({
        streams: [...selection.streams],
        ossTools: [...selection.ossTools],
      }),
    );
  } catch {
    // Private mode: the form still works, it just forgets.
  }
};

interface AgwAuthFailure {
  readonly scanId: string;
  readonly at: number;
}

const isAgwAuthFailure = (value: unknown): value is AgwAuthFailure =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { scanId?: unknown }).scanId === "string" &&
  typeof (value as { at?: unknown }).at === "number";

/** The scan whose files all failed with agw-auth, if the viewer recorded
 * one. A bare pre-P2 `"1"` carries no scan id and reads as absent. */
export const readAgwAuthFailure = (): AgwAuthFailure | undefined => {
  try {
    const raw = storageOf()?.getItem(AGW_AUTH_KEY);
    if (raw === undefined || raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return isAgwAuthFailure(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

export const markAgwAuthFailed = (failure: AgwAuthFailure): void => {
  try {
    storageOf()?.setItem(
      AGW_AUTH_KEY,
      JSON.stringify({ scanId: failure.scanId, at: failure.at }),
    );
  } catch {
    // Forgetful is fine.
  }
};

export const clearAgwAuthFailed = (): void => {
  try {
    storageOf()?.removeItem(AGW_AUTH_KEY);
  } catch {
    // Already gone.
  }
};
