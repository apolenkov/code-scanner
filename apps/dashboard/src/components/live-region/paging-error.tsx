/** Page-error block for the scan listings: the message plus an explicit
 * retry that restarts from the first page (auto-paging stays paused). */

import type { ScanPages } from "../../hooks/use-scan-detail/use-scan-pages.js";

export const PagingError = ({ pages }: { readonly pages: ScanPages }): React.JSX.Element | null => {
  if (pages.error === undefined) {
    return null;
  }
  return (
    <div className="py-3">
      <p role="alert" className="text-xs text-accent">
        {pages.error.message}
      </p>
      <button
        type="button"
        onClick={pages.retry}
        disabled={pages.loading}
        className="mt-2 min-h-8 rounded-[2px] border border-control px-3 py-1 text-xs text-ink hover:bg-surface disabled:text-ink-2"
      >
        {pages.loading ? "Retrying…" : "Retry loading scans"}
      </button>
    </div>
  );
};
