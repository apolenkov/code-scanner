import { useEffect } from "react";

const SUFFIX = "code-scanner";

/** Sets `document.title` to "<view> · code-scanner"; the view name is what
 * screen-reader users hear on navigation. */
export const useDocumentTitle = (view: string | undefined): void => {
  useEffect(() => {
    // A cleared view resets the title: keeping the previous screen's name
    // leaves the tab describing something that is gone.
    document.title = view === undefined ? SUFFIX : `${view} · ${SUFFIX}`;
  }, [view]);
};
