import {
  BUILTIN_STREAMS,
  detectorStreamLabel,
  streamTag,
} from "./finding-labels.js";
import { isSafePiReason, piReasonLabel } from "./pi-reason.js";
import type { CoverageByStream, ViewerFile } from "./report-data.js";

/** Per-engine coverage: checked / skipped (with reasons) / errors for each
 * engine the scan ran. An engine the scan did not select has no row, so a
 * local report is not padded with services it never called. Shared by the
 * report viewer and the dashboard. */

/** Only pure read-phase skips never reach any detector. Size, binary and
 * encoding files can still be checked by scansSkipped detectors. */
const ALL_STREAM_SKIP_REASONS = new Set([
  "missing",
  "symlink",
  "submodule",
  "untracked",
]);

const skipReasons = (
  files: readonly ViewerFile[],
  stream: string,
  skipped: number,
): string => {
  if (skipped === 0) return "";
  const counts: Record<string, number> = {};
  const bump = (reason: string) => {
    counts[reason] = (counts[reason] ?? 0) + 1;
  };
  for (const file of files) {
    if (
      file.verdict === "skipped" &&
      ALL_STREAM_SKIP_REASONS.has(file.reason)
    ) {
      bump(file.reason);
    } else if (
      stream === "pi" &&
      file.piStatus === "technical-skip" &&
      isSafePiReason(file.piReason)
    ) {
      bump(piReasonLabel(file.piReason));
    }
  }
  const labels = Object.entries(counts).map(
    ([reason, count]) => `${reason} ${count}`,
  );
  const recorded = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (recorded > skipped) return "Skip reasons not recorded";
  if (recorded < skipped) labels.push("Skip reasons not recorded");
  return labels.join(", ");
};

export const StreamTag = ({ stream }: { readonly stream: string }) => (
  <abbr
    title={detectorStreamLabel(stream)}
    className="rounded-[3px] border border-control px-1.5 py-0.5 font-mono text-xs font-medium text-ink no-underline"
  >
    {streamTag(stream)}
  </abbr>
);

/** Engines the scan was asked to run; defaults to those with coverage. */
export const selectedEngines = (
  coverage: CoverageByStream | undefined,
  selected: readonly string[] | undefined,
): ReadonlySet<string> => new Set(selected ?? Object.keys(coverage ?? {}));

const EngineLine = ({
  stream,
  coverage,
  reasons,
}: {
  readonly stream: string;
  readonly coverage: CoverageByStream[string] | undefined;
  readonly reasons: string;
}) => (
  <li className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-300">
    <StreamTag stream={stream} />
    {coverage === undefined ? (
      <span className="text-zinc-400">no coverage recorded</span>
    ) : (
      <>
        <span>
          {coverage.checked > 0 && <span className="text-ok">✓ </span>}
          {coverage.checked} checked
        </span>
        <span>
          skipped {coverage.skipped}
          {coverage.skipped > 0 && reasons !== "" && ` (${reasons})`}
        </span>
        <span>errors {coverage.errors}</span>
      </>
    )}
  </li>
);

export const EngineCoverage = ({
  coverage,
  files,
  selected,
}: {
  readonly coverage: CoverageByStream | undefined;
  readonly files: readonly ViewerFile[];
  /** Streams the scan was asked to run; defaults to those with coverage. */
  readonly selected?: readonly string[] | undefined;
}) => {
  const chosen = selectedEngines(coverage, selected);
  const custom = [
    ...new Set([...chosen, ...Object.keys(coverage ?? {})]),
  ].filter((s) => !BUILTIN_STREAMS.includes(s));
  const shown = [...BUILTIN_STREAMS, ...custom].filter(
    (stream) => chosen.has(stream) || coverage?.[stream] !== undefined,
  );
  if (shown.length === 0) return null;
  return (
    <ul aria-label="Coverage by engine" className="mt-2 flex flex-col gap-1">
      {shown.map((stream) => (
        <EngineLine
          key={stream}
          stream={stream}
          coverage={coverage?.[stream]}
          reasons={skipReasons(files, stream, coverage?.[stream]?.skipped ?? 0)}
        />
      ))}
    </ul>
  );
};
