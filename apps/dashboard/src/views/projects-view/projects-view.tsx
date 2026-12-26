/** Projects: one card per scanned directory with the latest run, the
 * findings delta to the previous run, and a findings sparkline. */

import { useEffect } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { CopyPath } from "../../components/copy-path/copy-path.js";
import { QueueSection, useQueue } from "../../components/queue/queue-section.js";
import { HistoryBadge, ReadScan } from "../../components/scan-summary/history-badge.js";
import { PagingError } from "../../components/scan-summary/paging-error.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import { useScanPages } from "../../hooks/scan-detail/use-scan-pages.js";
import { formatDayTime, pluralize } from "../../model/format.js";
import type { ProjectGroup } from "../../model/scan/projects.js";
import { deltaLabel, groupByProject } from "../../model/scan/projects.js";
import type { UrlState } from "../../model/url-state.js";

const SPARK_WIDTH = 60;
const SPARK_HEIGHT = 16;

/** Findings sparkline over recent runs (60×16, text alternative included). */
const Sparkline = ({ values }: { readonly values: readonly number[] }) => {
  if (values.length === 0) {
    return null;
  }
  const max = Math.max(...values, 1);
  const points = values
    .map((value, index) => {
      const x = values.length === 1 ? SPARK_WIDTH / 2 : (index / (values.length - 1)) * SPARK_WIDTH;
      const y = SPARK_HEIGHT - 1 - (value / max) * (SPARK_HEIGHT - 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      role="img"
      aria-label={`findings over the last ${pluralize(values.length, "scan")}: ${values.join(", ")}`}
      className="text-ink-2"
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  );
};

interface CardActionsProps {
  readonly group: ProjectGroup;
  readonly busy: boolean;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const newScanPatch = (targetDir: string): Partial<UrlState> => ({
  view: "new",
  path: targetDir,
  scan: null,
  resume: null,
});

const ACTION_BUTTON =
  "min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-bg";

const CardActions = ({ group, busy, setUrl }: CardActionsProps) => (
  <div className="mt-2 flex flex-wrap gap-2">
    <button
      type="button"
      onClick={() => {
        setUrl({ scan: group.latest.id }, "push");
      }}
      className={ACTION_BUTTON}
    >
      Open
    </button>
    <button
      type="button"
      onClick={() => {
        setUrl(newScanPatch(group.targetDir), "push");
      }}
      className={ACTION_BUTTON}
    >
      {busy ? "Queue scan" : "Scan now"}
    </button>
  </div>
);

interface ProjectCardProps {
  readonly group: ProjectGroup;
  readonly busy: boolean;
  readonly queued: boolean;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const ProjectSummary = ({ group, queued }: Pick<ProjectCardProps, "group" | "queued">) => {
  const delta = deltaLabel(group.delta);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm text-ink">{group.repoName}</h2>
        <HistoryBadge scan={group.latest} />
        {queued && <span className="text-xs text-ink-2">queued</span>}
        <span className="font-mono text-xs text-ink-2">
          {formatDayTime(group.latest.startedAt)} ·{" "}
          {pluralize(group.latest.counts.findings, "finding")}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-ink-2">
        <span className="break-all">{group.targetDir}</span>
        <CopyPath path={group.targetDir} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
        <span>
          <span aria-hidden="true">{delta.glyph}</span> {delta.text}
        </span>
        <Sparkline values={group.spark} />
      </div>
    </>
  );
};

const ProjectCard = ({ group, busy, queued, setUrl }: ProjectCardProps) => (
  <article
    aria-label={`project ${group.repoName}`}
    className="border border-rule bg-surface px-3 py-2"
  >
    <ProjectSummary group={group} queued={queued} />
    <CardActions group={group} busy={busy} setUrl={setUrl} />
  </article>
);

/** Whole history for the cards: pages accumulate until the total lands.
 * A page error pauses the loop — the Retry button restarts it. */
const useAllScans = (api: DashboardApi) => {
  const pages = useScanPages(api, null);
  useEffect(() => {
    if (pages.hasMore && !pages.loading && !pages.loadingMore && pages.error === undefined) {
      pages.loadMore();
    }
  }, [pages]);
  return pages;
};

const ProjectGrid = ({
  groups,
  busy,
  queuedDirs,
  setUrl,
}: {
  readonly groups: readonly ProjectGroup[];
  readonly busy: boolean;
  readonly queuedDirs: ReadonlySet<string>;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <div className="mt-3 grid gap-3 sm:grid-cols-2">
    {groups.map((group) => (
      <ProjectCard
        key={group.targetDir}
        group={group}
        busy={busy}
        queued={queuedDirs.has(group.targetDir)}
        setUrl={setUrl}
      />
    ))}
  </div>
);

const ProjectsHeader = ({
  total,
  projects,
}: {
  readonly total: number;
  readonly projects: number;
}) => (
  <div className="flex flex-wrap items-baseline gap-x-4 border-b border-rule pb-2">
    <h1 className="text-base text-ink">Projects</h1>
    {total > 0 && (
      <span className="font-mono text-xs text-ink-2">{pluralize(projects, "project")}</span>
    )}
  </div>
);

export const ProjectsView = ({
  api,
  setUrl,
}: {
  readonly api: DashboardApi;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}): React.JSX.Element => {
  const pages = useAllScans(api);
  const queue = useQueue(api);
  const groups = groupByProject(pages.scans);
  const busy = (queue.snapshot?.active ?? null) !== null;
  const queuedDirs = new Set(queue.snapshot?.items.map((item) => item.targetDir) ?? []);
  return (
    <section aria-label="projects" className="py-3">
      <ProjectsHeader total={pages.total} projects={groups.length} />
      <QueueSection queue={queue} setUrl={setUrl} />
      {pages.loading && <p className="py-8 text-sm text-ink-2">loading…</p>}
      {pages.error !== undefined && pages.scans.length === 0 ? null : (
        <ReadScan value={api.scan}>
          <ProjectGrid groups={groups} busy={busy} queuedDirs={queuedDirs} setUrl={setUrl} />
        </ReadScan>
      )}
      <PagingError pages={pages} />
      {!pages.loading && groups.length === 0 && pages.error === undefined && (
        <p className="py-8 text-sm text-ink-2">No scans yet.</p>
      )}
    </section>
  );
};
