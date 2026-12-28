// One findings-table row with location, excerpt, source and details.
// Split from findings-table.tsx so the table module stays focused on grouping,
// headers and the empty state.

import type { ViewerFinding } from "../../model/model.js";
import { StreamTag } from "../../report/engine-coverage.js";
import { SeverityBadge } from "../../report/severity-badge.js";
import type { ExcerptMode } from "./finding-details.js";
import { FindingDetails } from "./finding-details.js";
import { findingEngineLabel, findingKindLabel } from "./finding-labels.js";

const lineSuffix = (finding: ViewerFinding): string =>
  finding.span === undefined ? "" : `:${String(finding.span.startLine)}`;

const LocationPath = ({ path, line }: { readonly path: string; readonly line: string }) => {
  const slash = path.lastIndexOf("/");
  const dir = slash === -1 ? "" : path.slice(0, slash + 1);
  const base = slash === -1 ? path : path.slice(slash + 1);
  return (
    <div className="break-all">
      {dir !== "" && <span className="text-zinc-500">{dir}</span>}
      <strong className="font-semibold text-zinc-200">
        {base}
        {line}
      </strong>
    </div>
  );
};

const LocationCell = ({ finding }: { readonly finding: ViewerFinding }) => (
  <td className="px-4 py-1.5 font-mono text-xs max-sm:order-2 max-sm:col-span-2 max-sm:p-0">
    {finding.paths.map((path) => (
      <LocationPath key={path} path={path} line={lineSuffix(finding)} />
    ))}
  </td>
);

const InspectorButton = ({ onOpen }: { readonly onOpen: (opener: HTMLButtonElement) => void }) => (
  <button
    type="button"
    onClick={(event) => {
      onOpen(event.currentTarget);
    }}
    className="mt-1 inline-flex min-h-6 w-fit cursor-pointer items-center rounded-sm px-1 text-xs text-zinc-300 underline decoration-dotted underline-offset-2"
  >
    Open in inspector
  </button>
);

const ExcerptCell = ({
  finding,
  excerptMode,
  onOpenInspector,
}: {
  readonly finding: ViewerFinding;
  readonly excerptMode: ExcerptMode;
  readonly onOpenInspector?: (finding: ViewerFinding, opener: HTMLButtonElement) => void;
}) => (
  <td className="px-4 py-1.5 max-sm:order-3 max-sm:col-span-2 max-sm:p-0">
    {excerptMode === "not-stored" ? (
      <span className="text-xs text-zinc-300">Not stored</span>
    ) : (
      <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-200">
        {finding.excerpt}
      </code>
    )}
    {onOpenInspector === undefined ? (
      <FindingDetails finding={finding} excerptMode={excerptMode} />
    ) : (
      <InspectorButton
        onOpen={(opener) => {
          onOpenInspector(finding, opener);
        }}
      />
    )}
  </td>
);

const SourceCell = ({ finding }: { readonly finding: ViewerFinding }) => {
  const streams = [...finding.detectors].sort((left, right) => left.localeCompare(right, "en"));
  const engines = [...(finding.engines ?? [])].sort((left, right) =>
    left.localeCompare(right, "en"),
  );
  return (
    <td className="px-4 py-1.5 text-xs max-sm:order-4 max-sm:p-0">
      <div className="flex flex-col gap-1 max-sm:flex-row max-sm:flex-wrap max-sm:items-center max-sm:gap-2">
        {engines.length > 0 && (
          <span className="flex flex-wrap gap-x-2 font-medium text-zinc-100">
            {engines.map((engine) => (
              <span key={engine}>{findingEngineLabel(engine)}</span>
            ))}
          </span>
        )}
        <span className="flex flex-wrap gap-1">
          {streams.length === 0
            ? "Stream unknown"
            : streams.map((stream) => <StreamTag key={stream} stream={stream} />)}
        </span>
      </div>
    </td>
  );
};

interface FindingRowProps {
  readonly finding: ViewerFinding;
  readonly showId: boolean;
  readonly excerptMode: ExcerptMode;
  readonly onOpenInspector?: (finding: ViewerFinding, opener: HTMLButtonElement) => void;
}

export const FindingRow = ({
  finding,
  showId,
  excerptMode,
  onOpenInspector,
}: FindingRowProps): React.JSX.Element => (
  <tr className="border-b border-zinc-800 align-top hover:bg-zinc-900 max-sm:grid max-sm:grid-cols-[auto_1fr] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-4 max-sm:py-3">
    <td className="px-4 py-1.5 text-xs max-sm:order-1 max-sm:col-span-2 max-sm:p-0">
      <span className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <span className="text-zinc-200">{findingKindLabel(finding.kind)}</span>
      </span>
    </td>
    <LocationCell finding={finding} />
    <ExcerptCell
      finding={finding}
      excerptMode={excerptMode}
      {...(onOpenInspector === undefined ? {} : { onOpenInspector })}
    />
    <SourceCell finding={finding} />
    {showId && (
      <td className="px-4 py-1.5 font-mono text-xs text-zinc-300 max-sm:order-5 max-sm:col-span-2 max-sm:p-0">
        {finding.id}
      </td>
    )}
  </tr>
);
