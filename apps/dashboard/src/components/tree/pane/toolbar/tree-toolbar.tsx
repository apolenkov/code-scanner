/** File-tree toolbar: collapse/expand/problems, the open counter,
 * the All/Problems/Errors/Skipped filter and the tree search field. */

import type { FailedTool, TreeFilter } from "../../../../model/files/tree/tree-visible.js";
import { pluralize } from "../../../../model/format.js";

const FILTERS: readonly {
  readonly value: TreeFilter;
  readonly label: string;
}[] = [
  { value: "all", label: "All" },
  { value: "problems", label: "Problems" },
  { value: "errors", label: "Errors" },
  { value: "skipped", label: "Skipped" },
  { value: "failed-tool", label: "Failed tool" },
];

const FAILED_TOOLS: readonly {
  readonly value: FailedTool | "any";
  readonly label: string;
}[] = [
  { value: "any", label: "Any tool" },
  { value: "agw", label: "Anonymization gateway" },
  { value: "pi", label: "Pi" },
  { value: "gitleaks", label: "gitleaks" },
  { value: "fio", label: "FIO" },
];

const buttonClasses =
  "rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-accent";

interface TreeToolbarProps {
  readonly openCount: number;
  readonly folderCount: number;
  readonly onCollapseAll: () => void;
  readonly onRequestExpandAll: () => void;
  readonly onExpandProblems: () => void;
  readonly confirmExpand: boolean;
  readonly onConfirmExpandAll: () => void;
  readonly onCancelExpandAll: () => void;
  readonly filter: TreeFilter;
  readonly onFilterChange: (filter: TreeFilter) => void;
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
}

type ToolbarActions = Pick<
  TreeToolbarProps,
  "openCount" | "folderCount" | "onCollapseAll" | "onRequestExpandAll" | "onExpandProblems"
>;

/** Collapse/expand/problems buttons plus the open-folders counter. */
const ToolbarActions = ({
  openCount,
  folderCount,
  onCollapseAll,
  onRequestExpandAll,
  onExpandProblems,
}: ToolbarActions) => (
  <div className="flex flex-wrap items-center gap-2">
    <button type="button" onClick={onCollapseAll} className={buttonClasses}>
      Collapse all
    </button>
    <button type="button" onClick={onRequestExpandAll} className={buttonClasses}>
      Expand all
    </button>
    <button type="button" onClick={onExpandProblems} className={buttonClasses}>
      Expand problems
    </button>
    <span className="font-mono text-xs text-ink-2">
      {openCount} of {pluralize(folderCount, "folder")} open
    </span>
  </div>
);

type ExpandConfirm = Pick<
  TreeToolbarProps,
  "folderCount" | "confirmExpand" | "onConfirmExpandAll" | "onCancelExpandAll"
>;

/** Inline confirmation before mounting thousands of rows at once. */
const ExpandConfirm = ({
  folderCount,
  confirmExpand,
  onConfirmExpandAll,
  onCancelExpandAll,
}: ExpandConfirm) =>
  confirmExpand ? (
    <p className="flex flex-wrap items-center gap-2 text-xs text-ink">
      <span>Expand {pluralize(folderCount, "folder")}? This mounts every row at once.</span>
      <button type="button" onClick={onConfirmExpandAll} className={buttonClasses}>
        Expand
      </button>
      <button type="button" onClick={onCancelExpandAll} className={buttonClasses}>
        Cancel
      </button>
    </p>
  ) : null;

/** Tool picker behind the Failed tool filter. */
const FailedToolPicker = ({
  failedTool,
  onFailedToolChange,
}: {
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange: (tool: FailedTool | null) => void;
}) => (
  <label className="flex items-center gap-1 text-xs text-ink-2">
    Tool
    <select
      aria-label="Failed tool"
      value={failedTool ?? "any"}
      onChange={(event) => {
        const value = event.target.value;
        onFailedToolChange(value === "any" ? null : (value as FailedTool));
      }}
      className="rounded-[2px] border border-control bg-bg px-1 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-accent"
    >
      {FAILED_TOOLS.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  </label>
);

/** Tree content filter: toggle buttons with pressed state. */
interface FilterGroupProps {
  readonly filter: TreeFilter;
  readonly onFilterChange: (filter: TreeFilter) => void;
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
}

const FilterGroup = (props: FilterGroupProps) => (
  <div role="group" aria-label="Tree filter" className="flex flex-wrap gap-2">
    {FILTERS.map((item) => (
      <button
        key={item.value}
        type="button"
        aria-pressed={props.filter === item.value}
        onClick={() => {
          props.onFilterChange(item.value);
        }}
        className={`${buttonClasses} ${props.filter === item.value ? "border-accent font-semibold" : ""}`}
      >
        {item.label}
      </button>
    ))}
    {props.filter === "failed-tool" && props.onFailedToolChange !== undefined && (
      <FailedToolPicker
        {...(props.failedTool === undefined || props.failedTool === null
          ? {}
          : { failedTool: props.failedTool })}
        onFailedToolChange={props.onFailedToolChange}
      />
    )}
  </div>
);

type SearchField = Pick<TreeToolbarProps, "query" | "onQueryChange">;

/** Tree search: name substring, serialized to `?tq=` by the pane. */
const SearchField = ({ query, onQueryChange }: SearchField) => (
  <input
    type="search"
    name="tree-filter"
    aria-label="Filter files"
    placeholder="Filter files…"
    spellCheck={false}
    value={query}
    onChange={(event) => {
      onQueryChange(event.target.value);
    }}
    className="min-w-32 flex-1 rounded-[2px] border border-control bg-bg px-2 py-1 font-mono text-xs text-ink max-sm:basis-full focus-visible:outline-2 focus-visible:outline-accent"
  />
);

export const TreeToolbar = (props: TreeToolbarProps): React.JSX.Element => (
  <div className="space-y-2">
    <ToolbarActions
      openCount={props.openCount}
      folderCount={props.folderCount}
      onCollapseAll={props.onCollapseAll}
      onRequestExpandAll={props.onRequestExpandAll}
      onExpandProblems={props.onExpandProblems}
    />
    <ExpandConfirm
      folderCount={props.folderCount}
      confirmExpand={props.confirmExpand}
      onConfirmExpandAll={props.onConfirmExpandAll}
      onCancelExpandAll={props.onCancelExpandAll}
    />
    <div className="flex flex-wrap items-center gap-2">
      <FilterGroup
        filter={props.filter}
        onFilterChange={props.onFilterChange}
        {...(props.failedTool === undefined || props.failedTool === null
          ? {}
          : { failedTool: props.failedTool })}
        {...(props.onFailedToolChange === undefined
          ? {}
          : { onFailedToolChange: props.onFailedToolChange })}
      />
      <SearchField query={props.query} onQueryChange={props.onQueryChange} />
    </div>
  </div>
);
