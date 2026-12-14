// URL-hash state helpers that persist viewer selections across reloads.
import { useEffect } from "react";

/** Viewer state kept in the URL hash (`#tab=files&severity=high`) so a
 * reload or a shared link restores the view. Works from file:// because the
 * hash never leaves the browser. Writers merge into the existing hash, so
 * the tab and the filters can each own their own keys. */

type HashState = Readonly<Record<string, string>>;

export const readHash = (): HashState =>
  Object.fromEntries(new URLSearchParams(window.location.hash.replace(/^#/, "")).entries());

const applyHashPatch = (params: URLSearchParams, patch: HashState): void => {
  Object.entries(patch).forEach(([key, value]) => {
    if (value === "") {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  });
};

/** Merge `patch` into the hash; an empty value removes the key. */
const writeHash = (patch: HashState): void => {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  applyHashPatch(params, patch);
  const next = params.toString();
  // The raw hash may spell the same query differently (`%20` vs `+`, key
  // order): comparing it verbatim rewrote the URL on every mount.
  const current = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  if (next !== current.toString()) {
    const suffix = next === "" ? "" : `#${next}`;
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search + suffix,
    );
  }
};

export const useHashState = (patch: HashState): void => {
  const serialized = JSON.stringify(patch);
  useEffect(() => {
    writeHash(JSON.parse(serialized) as HashState);
  }, [serialized]);
};
