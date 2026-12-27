import { type ReactNode, useLayoutEffect, useRef } from "react";

import type { UrlState } from "../../model/url-state.js";

/** The findings table is a secondary view (the tree and the problem spots
 * come first), so it sits in a closed block. Filter or grouping parameters
 * in the URL open it: a shared link must land on what it filters. */
const hasCatalogParams = (url: UrlState): boolean =>
  [url.kind, url.detector, url.severity, url.verdict, url.q, url.file].some(
    (value) => value !== null,
  ) ||
  url.group !== "kind" ||
  url.sort !== "severity";

export const CatalogDetails = ({
  url,
  children,
}: {
  readonly url: UrlState;
  readonly children: ReactNode;
}): React.JSX.Element => {
  const details = useRef<HTMLDetailsElement>(null);
  const hasParams = hasCatalogParams(url);

  // Let the browser own manual toggles. Only entering a filtered view opens it.
  useLayoutEffect(() => {
    if (hasParams && details.current !== null) {
      details.current.open = true;
    }
  }, [hasParams]);

  return (
    <details ref={details} className="mt-6">
      <summary className="cursor-pointer text-sm text-ink-2">All findings (table)</summary>
      {children}
    </details>
  );
};
