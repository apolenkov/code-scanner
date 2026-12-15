import { useEffect, useRef } from "react";

/** IntersectionObserver sentinel: requests the next page when the list
 * end scrolls into view. */
const useSentinel = (
  hasMore: boolean,
  onLoadMore: () => void,
): React.RefObject<HTMLDivElement | null> => {
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!hasMore || sentinel === null) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        onLoadMore();
      }
    });
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [hasMore, onLoadMore]);
  return sentinelRef;
};

const LoadMoreButton = ({
  loading,
  onClick,
}: {
  readonly loading: boolean;
  readonly onClick: () => void;
}) => (
  <button
    type="button"
    disabled={loading}
    onClick={onClick}
    className="min-h-8 rounded-[2px] border border-control px-3 text-xs text-ink hover:bg-surface disabled:text-ink-2"
  >
    {loading ? "Loading…" : "Load more"}
  </button>
);

/** Shared pagination stays outside any collapsible project section. */
export const ScanPagination = ({
  hasMore,
  loading = false,
  onLoadMore,
}: {
  readonly hasMore: boolean;
  readonly loading?: boolean;
  readonly onLoadMore: () => void;
}): React.JSX.Element | null => {
  const sentinelRef = useSentinel(hasMore, onLoadMore);
  return hasMore ? (
    <div ref={sentinelRef} className="py-3 text-center text-xs text-ink-2">
      <LoadMoreButton loading={loading} onClick={onLoadMore} />
    </div>
  ) : null;
};
