import type { ReactNode } from "react";

import type { UrlState } from "../../model/tools-summary/url-state.js";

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
}): React.JSX.Element => (
  <details open={hasCatalogParams(url)} className="mt-6">
    <summary className="cursor-pointer text-sm text-ink-2">All findings (table)</summary>
    {children}
  </details>
);
