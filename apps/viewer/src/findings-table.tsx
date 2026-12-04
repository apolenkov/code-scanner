import { EmptyBody } from "./empty-body.js";
import type { ExcerptMode } from "./finding-details.js";
import { GroupBody } from "./finding-group-body.js";
import type { FindingGroup, GroupBy, ViewerFinding } from "./model.js";

const EXCERPT_LABELS: Readonly<Record<ExcerptMode, string>> = {
  masked: "Masked Excerpt",
  revealed: "Unmasked Excerpt (--reveal)",
  "not-stored": "Excerpt Not Stored (--reveal)",
};

const TableHead = ({
  showId,
  excerptMode,
}: {
  readonly showId: boolean;
  readonly excerptMode: ExcerptMode;
}) => (
  <thead className="max-sm:sr-only">
    <tr className="border-b border-zinc-800 text-left text-xs text-zinc-300">
      <th scope="col" className="px-4 py-2 font-medium">
        Finding
      </th>
      <th scope="col" className="px-4 py-2 font-medium">
        Location
      </th>
      <th scope="col" className="px-4 py-2 font-medium">
        {EXCERPT_LABELS[excerptMode]}
      </th>
      <th scope="col" className="px-4 py-2 font-medium">
        Source
      </th>
      {showId && (
        <th scope="col" className="px-4 py-2 font-medium">
          ID
        </th>
      )}
    </tr>
  </thead>
);

const CAPTIONS: Readonly<Record<ExcerptMode, string>> = {
  masked: "Findings and masked excerpts",
  revealed: "Findings and unmasked excerpts (--reveal)",
  "not-stored": "Findings without stored excerpts (--reveal)",
};

/** Scrollable region + table + caption + header around the bodies. */
const TableShell = ({
  regionLabel,
  excerptMode,
  showId,
  children,
}: {
  readonly regionLabel: string;
  readonly excerptMode: ExcerptMode;
  readonly showId: boolean;
  readonly children: React.ReactNode;
}) => (
  <div
    role="region"
    aria-label={regionLabel}
    tabIndex={0}
    className="overflow-x-auto"
  >
    <div className="sm:min-w-[760px]">
      <table className="w-full border-collapse text-sm max-sm:block">
        <caption className="sr-only">{CAPTIONS[excerptMode]}</caption>
        <TableHead showId={showId} excerptMode={excerptMode} />
        {children}
      </table>
    </div>
  </div>
);

const BASE_COLUMN_COUNT = 4;

const columnCount = (showId: boolean): number =>
  BASE_COLUMN_COUNT + (showId ? 1 : 0);

const isEmptyTable = (
  groups: readonly FindingGroup[],
  grouped: boolean,
): boolean =>
  groups.length === 0 ||
  (!grouped && groups.every((group) => group.items.length === 0));

interface FindingsTableProps {
  readonly groups: readonly FindingGroup[];
  readonly grouped: boolean;
  /** Override the group header cell content (e.g. dashboard file groups). */
  readonly renderGroupHeader?: (group: FindingGroup) => React.ReactNode;
  readonly showId?: boolean;
  readonly groupBy?: GroupBy;
  readonly excerptMode?: ExcerptMode;
  readonly regionLabel?: string;
  /** Empty-state action; omitted when no filter is active. */
  readonly onClearFilters?: () => void;
  /** When set, rows offer "Open in inspector" instead of inline details. */
  readonly onOpenInspector?: (finding: ViewerFinding) => void;
}

/** One body per group; keys collapse the ungrouped table to one body. */
const GroupBodies = ({
  groups,
  grouped,
  columns,
  renderGroupHeader,
  showId,
  groupBy,
  excerptMode,
  onOpenInspector,
}: {
  readonly groups: readonly FindingGroup[];
  readonly grouped: boolean;
  readonly columns: number;
  readonly renderGroupHeader?: (group: FindingGroup) => React.ReactNode;
  readonly showId: boolean;
  readonly groupBy?: GroupBy;
  readonly excerptMode: ExcerptMode;
  readonly onOpenInspector?: (finding: ViewerFinding) => void;
}) => (
  <>
    {groups.map((group) => (
      <GroupBody
        key={group.key === "" ? "__all" : group.key}
        group={group}
        grouped={grouped}
        columns={columns}
        {...(renderGroupHeader === undefined ? {} : { renderGroupHeader })}
        showId={showId}
        {...(groupBy === undefined ? {} : { groupBy })}
        excerptMode={excerptMode}
        {...(onOpenInspector === undefined ? {} : { onOpenInspector })}
      />
    ))}
  </>
);

/** Findings table with readable labels and keyboard-accessible details. */
export const FindingsTable = ({
  groups,
  grouped,
  renderGroupHeader,
  showId = true,
  groupBy,
  excerptMode = "masked",
  regionLabel = "findings table",
  onClearFilters,
  onOpenInspector,
}: FindingsTableProps) => {
  const columns = columnCount(showId);
  const empty = isEmptyTable(groups, grouped);
  return (
    <TableShell
      regionLabel={regionLabel}
      excerptMode={excerptMode}
      showId={showId}
    >
      <GroupBodies
        groups={groups}
        grouped={grouped}
        columns={columns}
        {...(renderGroupHeader === undefined ? {} : { renderGroupHeader })}
        showId={showId}
        {...(groupBy === undefined ? {} : { groupBy })}
        excerptMode={excerptMode}
        {...(onOpenInspector === undefined ? {} : { onOpenInspector })}
      />
      {empty && (
        <EmptyBody
          columns={columns}
          {...(onClearFilters === undefined ? {} : { onClearFilters })}
        />
      )}
    </TableShell>
  );
};
