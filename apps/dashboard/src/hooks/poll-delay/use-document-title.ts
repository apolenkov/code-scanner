import { useEffect } from "react";

const SUFFIX = "code-scanner";

const setDocumentTitle = (value: string): void => {
  const existing = document.head.querySelector("title");
  const title = existing ?? document.createElement("title");
  if (existing === null) {
    document.head.append(title);
  }
  title.replaceChildren(document.createTextNode(value));
};

/** Sets `document.title` to "<view> · code-scanner"; the view name is what
 * screen-reader users hear on navigation. */
export const useDocumentTitle = (view: string | undefined): void => {
  useEffect(() => {
    // A cleared view resets the title: keeping the previous screen's name
    // leaves the tab describing something that is gone.
    setDocumentTitle(view === undefined ? SUFFIX : `${view} · ${SUFFIX}`);
  }, [view]);
};
