import { streamTag } from "@codescan/viewer";

import type { ApiScanDetail } from "../../api/types.js";
import { formatDayTime, pluralize } from "../../model/format.js";
import { resolveRunOutcome } from "../../model/progress/run/run-outcome.js";
import { hasLiveJob, isResumableStatus } from "../../model/scan/scan-status.js";
import { CopyPath } from "../copy-path/copy-path.js";
import { OutcomeBadge } from "./badges.js";
import { EngineTags, FlaggedRatio, SeverityCounts } from "./scan-facts.js";

/** Scan header: repo + head, status, streams and coverage, plus the actions
 * that make sense for its state (Resume when stopped/failed, Add stream for
 * finished scans, Stop whenever a job is alive). */

const ACTION_CLASS =
  "min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-surface";

/** Stream keys whose findings survived the fuse+consolidate pass. */
const consolidatedStreams = (scan: ApiScanDetail): readonly string[] => [
  ...new Set(
    scan.runs
      .filter((run) => run.kind === "stream" && run.status === "completed")
      .map((run) => run.streamKey ?? run.detectorId)
      .filter((id): id is string => id !== undefined),
  ),
];

const outcomeProgress = (scan: ApiScanDetail) => {
  const job = scan.activeJob;
  if (job !== null) {
    return {
      status: "running" as const,
      coverage: job.perStream,
      totalFiles: job.files ?? job.total,
    };
  }
  return {
    status: scan.status,
    coverage: scan.coverage,
    totalFiles: scan.status === "running" ? scan.progress.total : scan.counts.files,
    ...(scan.interrupted === true ? { interrupted: true as const } : {}),
  };
};

const outcomeOf = (scan: ApiScanDetail, primaryError?: string) => {
  return (
    scan.outcome ??
    resolveRunOutcome({
      ...outcomeProgress(scan),
      legacySummary: scan.gates === undefined,
      selected: scan.request?.streams ?? scan.streams,
      ...(scan.gates === undefined ? {} : { gates: scan.gates }),
      ...(scan.stopReason === undefined ? {} : { stopReason: scan.stopReason }),
      ...(primaryError === undefined ? {} : { primaryError }),
    })
  );
};

const TitleRow = ({
  scan,
  primaryError,
}: {
  readonly scan: ApiScanDetail;
  readonly primaryError?: string;
}) => (
  <>
    <h1 className="font-mono text-base text-ink">
      {scan.repoName}
      <span className="ml-2 text-xs text-ink-2">{scan.targetDir}</span>
    </h1>
    <CopyPath path={scan.targetDir} />
    {scan.head !== undefined && <span className="font-mono text-xs text-ink-2">{scan.head}</span>}
    <OutcomeBadge outcome={outcomeOf(scan, primaryError)} />
    {scan.reveal && (
      <span
        className="rounded-[2px] border border-dashed border-accent px-1.5 py-0.5 text-xs text-accent"
        title="This scan ran with --reveal: the catalog shows metadata only, excerpts are not stored"
      >
        reveal · metadata only
      </span>
    )}
    <span className="font-mono text-xs tabular-nums text-ink-2">
      {formatDayTime(scan.startedAt)}
    </span>
  </>
);

const ActionButton = ({
  accent = false,
  disabled = false,
  onClick,
  children,
}: {
  readonly accent?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) => (
  <button
    type="button"
    aria-disabled={disabled || undefined}
    onClick={
      disabled
        ? undefined
        : (event) => {
            event.currentTarget.focus();
            onClick();
          }
    }
    className={accent ? `${ACTION_CLASS} border-accent text-accent` : ACTION_CLASS}
  >
    {children}
  </button>
);

const ScanActions = ({
  resumable,
  jobAlive,
  exporting,
  onResume,
  onAddStream,
  onExport,
}: {
  readonly resumable: boolean;
  readonly jobAlive: boolean;
  readonly exporting: boolean;
  readonly onResume: () => void;
  readonly onAddStream: () => void;
  readonly onExport: () => void;
}) => (
  <span className="ml-auto flex flex-wrap gap-2">
    {resumable && <ActionButton onClick={onResume}>Resume scan</ActionButton>}
    <ActionButton onClick={onAddStream}>Add stream</ActionButton>
    {!jobAlive && (
      <ActionButton disabled={exporting} onClick={onExport}>
        {exporting ? "Exporting…" : "Export report"}
      </ActionButton>
    )}
  </span>
);

/** Live-job and resumable flags derived from the scan's status fields. A
 * running row with a dead lease is crash residue: not a live job. */
const headerState = (
  scan: ApiScanDetail,
): { readonly jobAlive: boolean; readonly resumable: boolean } => ({
  jobAlive: hasLiveJob(scan),
  resumable: isResumableStatus(scan.status) || scan.interrupted === true,
});

const CountsLine = ({ scan }: { readonly scan: ApiScanDetail }) => {
  const consolidated = consolidatedStreams(scan);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <EngineTags streams={scan.streams} />
      <SeverityCounts counts={scan.counts} />
      <FlaggedRatio counts={scan.counts} />
      {consolidated.length > 0 && (
        <span className="text-ink-2">
          consolidated {consolidated.map((id) => streamTag(id)).join(" + ")}
        </span>
      )}
      {scan.staleFindings > 0 && (
        <span className="text-ink-2">
          {pluralize(scan.staleFindings, "stale finding")} excluded
        </span>
      )}
    </div>
  );
};

const OutcomeLine = ({
  scan,
  primaryError,
}: {
  readonly scan: ApiScanDetail;
  readonly primaryError?: string;
}) => {
  const outcome = outcomeOf(scan, primaryError);
  return <p className="mt-2 font-mono text-xs tabular-nums text-ink">{outcome.headline}</p>;
};

interface ScanHeaderProps {
  readonly scan: ApiScanDetail;
  readonly onResume: () => void;
  readonly onAddStream: () => void;
  readonly onExport: () => void;
  readonly exporting?: boolean;
  readonly primaryError?: string;
}

export const ScanHeader = ({
  scan,
  onResume,
  onAddStream,
  onExport,
  exporting = false,
  primaryError,
}: ScanHeaderProps): React.JSX.Element => {
  const { jobAlive, resumable } = headerState(scan);
  return (
    <header className="border-b border-rule py-3 wrap-anywhere">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
        <TitleRow scan={scan} {...(primaryError === undefined ? {} : { primaryError })} />
        <ScanActions
          resumable={resumable}
          jobAlive={jobAlive}
          exporting={exporting}
          onResume={onResume}
          onAddStream={onAddStream}
          onExport={onExport}
        />
      </div>
      <CountsLine scan={scan} />
      <OutcomeLine scan={scan} {...(primaryError === undefined ? {} : { primaryError })} />
    </header>
  );
};
