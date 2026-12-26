import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiScanSummary } from "../../api/types.js";
import { ReadScan } from "../../components/scan-summary/history-badge.js";
import { PagingError } from "../../components/scan-summary/paging-error.js";
import { ScanList } from "../../components/scan-summary/scan-list.js";
import { ScanPagination } from "../../components/scan-summary/scan-pagination.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import type { ScanPages } from "../../hooks/scan-detail/use-scan-pages.js";
import { useScanPages } from "../../hooks/scan-detail/use-scan-pages.js";
import { pluralize } from "../../model/format.js";
import { groupByProject } from "../../model/scan/projects.js";
import type { UrlState } from "../../model/url-state.js";

/** Scan history: filterable, infinite-scrolled list of past runs. The repo
 * filter lives in the URL (`?repo=`) so filtered views are shareable. */

const INPUT_CLASS = "rounded-[2px] border border-control bg-surface px-2 py-1 text-xs text-ink";

const RepoFilter = ({
  repo,
  setUrl,
}: {
  readonly repo: string | null;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <label className="ml-auto flex items-center gap-2 text-xs text-ink-2">
    Filter by Repo
    <input
      type="search"
      className={INPUT_CLASS}
      value={repo ?? ""}
      onChange={(event) => {
        setUrl({ repo: event.target.value === "" ? null : event.target.value }, "replace");
      }}
    />
  </label>
);

interface HistoryListProps {
  readonly scans: readonly ApiScanSummary[];
  readonly pages: ScanPages;
  readonly repo: string | null;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const HistoryList = ({ scans, pages, repo, setUrl }: HistoryListProps) => (
  <ScanList
    scans={scans}
    hasMore={pages.hasMore}
    loadingMore={pages.loadingMore}
    onLoadMore={pages.loadMore}
    onOpen={(scanId) => {
      setUrl({ scan: scanId }, "push");
    }}
    onResume={(scanId) => {
      setUrl({ view: "new", resume: scanId }, "push");
    }}
    {...(repo === null
      ? {}
      : {
          onClearFilter: () => {
            setUrl({ repo: null }, "replace");
          },
        })}
  />
);

/** One collapsible project section; shared paging lives after all sections. */
const ProjectSection = ({
  repoName,
  scans,
  open,
  pages,
  setUrl,
}: {
  readonly repoName: string;
  readonly scans: readonly ApiScanSummary[];
  readonly open: boolean;
  readonly pages: ScanPages;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <details open={open || undefined}>
    <summary className="cursor-pointer py-2 text-sm text-ink">
      {repoName} · {pluralize(scans.length, "scan")}
    </summary>
    <ScanList
      scans={scans}
      hasMore={false}
      onLoadMore={pages.loadMore}
      onOpen={(scanId) => {
        setUrl({ scan: scanId }, "push");
      }}
      onResume={(scanId) => {
        setUrl({ view: "new", resume: scanId }, "push");
      }}
    />
  </details>
);

const GroupedHistory = ({ pages, setUrl }: Pick<HistoryListProps, "pages" | "setUrl">) => {
  const groups = groupByProject(pages.scans);
  return (
    <>
      {groups.map((group, index) => (
        <ProjectSection
          key={group.targetDir}
          repoName={group.repoName}
          scans={group.scans}
          open={index === 0}
          pages={pages}
          setUrl={setUrl}
        />
      ))}
      <ScanPagination
        hasMore={pages.hasMore}
        loading={pages.loadingMore}
        onLoadMore={pages.loadMore}
      />
    </>
  );
};

const HistoryBody = ({
  pages,
  repo,
  setUrl,
}: {
  readonly pages: ScanPages;
  readonly repo: string | null;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => {
  if (pages.loading) {
    return <p className="py-8 text-sm text-ink-2">loading…</p>;
  }
  // A failed first page renders the alert above — not the "No scans yet"
  // empty state, which would read as a clean bill.
  if (pages.error !== undefined && pages.scans.length === 0) {
    return null;
  }
  // A repo filter narrows to one project: the flat list stays. Otherwise
  // scans group into one collapsible section per project.
  if (repo !== null || groupByProject(pages.scans).length <= 1) {
    return <HistoryList scans={pages.scans} pages={pages} repo={repo} setUrl={setUrl} />;
  }
  return <GroupedHistory pages={pages} setUrl={setUrl} />;
};

export const HistoryView = ({
  api,
  url,
  setUrl,
}: {
  readonly api: DashboardApi;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}): React.JSX.Element => {
  const pages = useScanPages(api, url.repo);

  return (
    <section aria-label="history" className="py-3">
      <div className="flex flex-wrap items-baseline gap-x-4 border-b border-rule pb-2">
        <h1 className="text-[15px] text-ink">Scan history</h1>
        {pages.total > 0 && (
          <span className="font-mono text-xs text-ink-2">{pluralize(pages.total, "scan")}</span>
        )}
        <RepoFilter repo={url.repo} setUrl={setUrl} />
      </div>
      <PagingError pages={pages} />
      <ReadScan value={api.scan}>
        <HistoryBody pages={pages} repo={url.repo} setUrl={setUrl} />
      </ReadScan>
    </section>
  );
};
