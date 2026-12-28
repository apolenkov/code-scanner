// Findings table with grouping, captions and keyboard-accessible details.
import type { FindingGroup, GroupBy, ViewerFinding } from "../model/model.js";
import { EmptyBody } from "./empty-body.js";
import type { ExcerptMode } from "./finding/finding-details.js";
import { GroupBody } from "./finding/finding-group-body.js";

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
  <div role="region" aria-label={regionLabel} tabIndex={0} className="overflow-x-auto">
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

const columnCount = (showId: boolean): number => BASE_COLUMN_COUNT + (showId ? 1 : 0);

const isEmptyTable = (groups: readonly FindingGroup[], grouped: boolean): boolean =>
  groups.length === 0 || (!grouped && groups.every((group) => group.items.length === 0));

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
  readonly onOpenInspector?: (
    finding: ViewerFinding,
    selectedPath: string | undefined,
    opener: HTMLButtonElement,
  ) => void;
}

interface GroupBodiesProps {
  readonly groups: readonly FindingGroup[];
  readonly grouped: boolean;
  readonly columns: number;
  readonly renderGroupHeader?: (group: FindingGroup) => React.ReactNode;
  readonly showId: boolean;
  readonly groupBy?: GroupBy;
  readonly excerptMode: ExcerptMode;
  readonly onOpenInspector?: (
    finding: ViewerFinding,
    selectedPath: string | undefined,
    opener: HTMLButtonElement,
  ) => void;
}

/** One body per group; keys collapse the ungrouped table to one body. */
const GroupBodies = (props: GroupBodiesProps): React.JSX.Element => (
  <>
    {props.groups.map((group) => (
      <GroupBody
        key={group.key === "" ? "__all" : group.key}
        group={group}
        grouped={props.grouped}
        columns={props.columns}
        {...(props.renderGroupHeader === undefined
          ? {}
          : { renderGroupHeader: props.renderGroupHeader })}
        showId={props.showId}
        {...(props.groupBy === undefined ? {} : { groupBy: props.groupBy })}
        excerptMode={props.excerptMode}
        {...(props.onOpenInspector === undefined ? {} : { onOpenInspector: props.onOpenInspector })}
      />
    ))}
  </>
);

interface TableOptions {
  readonly showId: boolean;
  readonly excerptMode: ExcerptMode;
  readonly regionLabel: string;
}

const tableOptions = (props: FindingsTableProps): TableOptions => ({
  showId: props.showId ?? true,
  excerptMode: props.excerptMode ?? "masked",
  regionLabel: props.regionLabel ?? "findings table",
});

const groupBodiesProps = (
  props: FindingsTableProps,
  columns: number,
  options: TableOptions,
): GroupBodiesProps => ({
  groups: props.groups,
  grouped: props.grouped,
  columns,
  showId: options.showId,
  excerptMode: options.excerptMode,
  ...(props.renderGroupHeader === undefined ? {} : { renderGroupHeader: props.renderGroupHeader }),
  ...(props.groupBy === undefined ? {} : { groupBy: props.groupBy }),
  ...(props.onOpenInspector === undefined ? {} : { onOpenInspector: props.onOpenInspector }),
});

/** Findings table with readable labels and keyboard-accessible details. */
export const FindingsTable = (props: FindingsTableProps): React.JSX.Element => {
  const options = tableOptions(props);
  const columns = columnCount(options.showId);
  const empty = isEmptyTable(props.groups, props.grouped);
  const clearFilters =
    props.onClearFilters === undefined ? {} : { onClearFilters: props.onClearFilters };
  return (
    <TableShell
      regionLabel={options.regionLabel}
      excerptMode={options.excerptMode}
      showId={options.showId}
    >
      <GroupBodies {...groupBodiesProps(props, columns, options)} />
      {empty && <EmptyBody columns={columns} {...clearFilters} />}
    </TableShell>
  );
};
