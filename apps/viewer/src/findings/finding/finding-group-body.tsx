// One group body: optional header row plus one row per finding.
/** One group body: optional header row plus one row per finding. */

import { displayPath } from "../../model/display-path.js";
import type { ViewerFinding } from "../../model/model.js";
import type { FindingGroup, GroupBy } from "../../model/model.js";
import { VerdictBadge } from "../../report/severity-badge.js";
import type { ExcerptMode } from "./finding-details.js";
import { findingCountLabel, findingKindLabel, piStatusLabel, streamTag } from "./finding-labels.js";
import { FindingRow } from "./finding-row.js";

interface GroupBodyProps {
  readonly group: FindingGroup;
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

const inspectorForGroup = (
  group: FindingGroup,
  open: GroupBodyProps["onOpenInspector"],
): { readonly onOpenInspector?: (finding: ViewerFinding, opener: HTMLButtonElement) => void } => {
  if (open === undefined) return {};
  const path = group.file?.path;
  return {
    onOpenInspector: (finding, opener) => {
      open(finding, path, opener);
    },
  };
};

export const GroupBody = ({
  group,
  grouped,
  columns,
  renderGroupHeader,
  showId,
  groupBy,
  excerptMode,
  onOpenInspector,
}: GroupBodyProps): React.JSX.Element => (
  <tbody className="max-sm:block">
    {grouped && (
      <GroupHeaderRow
        group={group}
        columns={columns}
        {...(renderGroupHeader === undefined ? {} : { renderGroupHeader })}
        {...(groupBy === undefined ? {} : { groupBy })}
      />
    )}
    {group.items.map((finding) => (
      <FindingRow
        key={finding.id}
        finding={finding}
        showId={showId}
        excerptMode={excerptMode}
        {...inspectorForGroup(group, onOpenInspector)}
      />
    ))}
  </tbody>
);

const GroupHeaderRow = ({
  group,
  columns,
  renderGroupHeader,
  groupBy,
}: {
  readonly group: FindingGroup;
  readonly columns: number;
  readonly renderGroupHeader?: (group: FindingGroup) => React.ReactNode;
  readonly groupBy?: GroupBy;
}) => {
  const grouping = groupBy === undefined ? {} : { groupBy };
  return (
    <tr className="max-sm:block">
      <td
        colSpan={columns}
        className="max-sm:block bg-zinc-900 px-4 py-1.5 font-mono text-xs text-zinc-300"
      >
        {renderGroupHeader === undefined ? (
          <DefaultGroupHeader group={group} {...grouping} />
        ) : (
          renderGroupHeader(group)
        )}
      </td>
    </tr>
  );
};

/** Default group header: file groups get the file path, its verdict badge
 * and the live finding count; key-based groups keep "key · count". */
const groupLabel = (group: FindingGroup, groupBy: GroupBy | undefined): string => {
  if (groupBy === "kind") return findingKindLabel(group.key);
  if (groupBy === "detector") return group.key.split("+").map(streamTag).join(" + ");
  return groupBy === "directory" ? displayPath(group.key) : group.key;
};

interface DefaultGroupHeaderProps {
  readonly group: FindingGroup;
  readonly groupBy?: GroupBy;
}

const DefaultGroupHeader = ({ group, groupBy }: DefaultGroupHeaderProps): React.JSX.Element => {
  if (group.file !== undefined) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all text-zinc-200">{displayPath(group.file.path)}</span>
        <VerdictBadge verdict={group.file.verdict} />
        {group.file.piStatus !== undefined && (
          <VerdictBadge verdict={piStatusLabel(group.file.piStatus)} />
        )}
        <span>{findingCountLabel(group.items.length)}</span>
      </span>
    );
  }
  const label = groupLabel(group, groupBy);
  return (
    <>
      {label} · {group.items.length}
    </>
  );
};
