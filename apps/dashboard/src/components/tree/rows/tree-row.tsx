/** One file-tree row: chevron, state glyph, highlightable name,
 * severity badges and the folder composition bar. */

import { displayPath } from "@codescan/viewer";

import type { FileTreeNode } from "../../../model/files/tree/file-tree.js";
import type { VisibleRow } from "../../../model/files/tree/tree-visible.js";
import { FileToolChips } from "./tool-chips.js";
import { CompositionBar } from "./tree-composition-bar.js";
import { FolderProgress } from "./tree-folder-progress.js";
import { rowKey } from "./tree-keys.js";
import { type Glyph, glyphFor, splitHighlight, TREE_GLYPHS } from "./tree-labels.js";
import { MoreRow } from "./tree-more-row.js";

/** One indent step in px; rows indent per tree level. */
const INDENT_PX = 16;

const ROW_GRID_CLASSES =
  "grid cursor-pointer grid-cols-[16px_16px_minmax(0,1fr)_auto_auto_56px] items-center max-sm:grid-cols-[44px_1em_minmax(0,1fr)_auto_auto_56px] max-[479px]:grid-cols-[44px_1em_minmax(0,1fr)_auto_56px] max-sm:min-h-[44px] max-sm:py-1 gap-x-1 rounded-[2px] py-0.5 font-mono text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-accent";

const ROW_SELECTED_CLASSES = "bg-code-hit outline-2 outline-accent";

const indentStyle = (level: number): { readonly paddingLeft: string } => ({
  paddingLeft: `${String((level - 1) * INDENT_PX)}px`,
});

const HighlightedName = ({ name, query }: { readonly name: string; readonly query: string }) => (
  <>
    {splitHighlight(name, query).map((run) =>
      run.hit ? <mark key={run.start}>{run.text}</mark> : <span key={run.start}>{run.text}</span>,
    )}
  </>
);

const badge = (glyph: Glyph, count: number, noun: string) =>
  count > 0 ? (
    <span aria-label={`${String(count)} ${noun}`} className={glyph.classes}>
      <span aria-hidden="true">{glyph.glyph}</span>
      {count}
    </span>
  ) : null;

const Badges = ({ node }: { readonly node: FileTreeNode }) => (
  <span className="flex flex-wrap items-center gap-1 max-[479px]:col-[3/5] font-mono text-xs">
    {badge(TREE_GLYPHS.high, node.bySeverity.high, "high")}
    {badge(TREE_GLYPHS.medium, node.bySeverity.medium, "medium")}
    {badge(TREE_GLYPHS.low, node.bySeverity.low, "low")}
    {badge(TREE_GLYPHS.error, node.errors, node.errors === 1 ? "error" : "errors")}
  </span>
);

interface RowMarkersProps {
  readonly node: FileTreeNode;
  readonly expanded: boolean;
  readonly glyph: Glyph;
  readonly onToggle: () => void;
}

const RowMarkers = ({ node, expanded, glyph, onToggle }: RowMarkersProps) => (
  <>
    {node.isFile ? (
      <span aria-hidden="true" className="text-center text-ink-2" />
    ) : (
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${expanded ? "Collapse" : "Expand"} ${displayPath(node.path)}`}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        className="rounded-[2px] text-center text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
      </button>
    )}
    <span className={glyph.classes}>
      <span aria-hidden="true">{glyph.glyph}</span>
      <span className="sr-only">{glyph.label}</span>
    </span>
  </>
);

const RowName = ({
  node,
  query,
  scanning,
  planned,
}: {
  readonly node: FileTreeNode;
  readonly query: string;
  readonly scanning: boolean;
  readonly planned: number | undefined;
}) => (
  <span
    className={`sm:truncate max-sm:wrap-anywhere max-[479px]:col-[3/-1] ${node.worst === "clean" ? "text-ink-2" : "text-ink"}`}
  >
    <HighlightedName name={node.name} query={query} />
    {!node.isFile && <FolderProgress node={node} planned={planned} scanning={scanning} />}
  </span>
);

interface TreeRowProps {
  readonly row: VisibleRow;
  readonly query: string;
  readonly scanning: boolean;
  readonly expanded: boolean;
  readonly selected: boolean;
  readonly active: boolean;
  /** Planned files per folder path; null without a usable plan. */
  readonly plannedByFolder: ReadonlyMap<string, number> | null;
  /** Streams selected for the scan, for the per-file tool chips. */
  readonly selectedStreams: readonly string[];
  /** Oss subtools selected for the scan; absent means the full set. */
  readonly ossTools?: readonly string[] | undefined;
  readonly onAction: (row: VisibleRow) => void;
  /** Folder chevron only: row clicks and Enter/Space select instead. */
  readonly onToggle: (path: string) => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
}

const rowClassName = (selected: boolean): string =>
  selected ? `${ROW_GRID_CLASSES} ${ROW_SELECTED_CLASSES}` : ROW_GRID_CLASSES;

interface GridCellsProps {
  readonly node: FileTreeNode;
  readonly query: string;
  readonly scanning: boolean;
  readonly expanded: boolean;
  readonly glyph: Glyph;
  readonly planned: number | undefined;
  readonly selectedStreams: readonly string[];
  readonly ossTools: readonly string[] | undefined;
  readonly onToggle: (path: string) => void;
}

const GridCells = (props: GridCellsProps) => (
  <>
    <RowMarkers
      node={props.node}
      expanded={props.expanded}
      glyph={props.glyph}
      onToggle={() => {
        props.onToggle(props.node.path);
      }}
    />
    <RowName
      node={props.node}
      query={props.query}
      scanning={props.scanning}
      planned={props.planned}
    />
    <Badges node={props.node} />
    <FileToolChips
      node={props.node}
      selectedStreams={props.selectedStreams}
      ossTools={props.ossTools}
    />
    <CompositionBar node={props.node} />
  </>
);

const gridCellsOf = (props: TreeRowProps & { readonly row: VisibleRow }): GridCellsProps => {
  const { node } = props.row;
  return {
    node,
    query: props.query,
    scanning: props.scanning,
    expanded: props.expanded,
    glyph: glyphFor(node, props.scanning),
    planned: props.plannedByFolder?.get(node.path),
    selectedStreams: props.selectedStreams,
    ossTools: props.ossTools,
    onToggle: props.onToggle,
  };
};

const GridRow = (props: TreeRowProps & { readonly row: VisibleRow }) => {
  const { row, active, onAction, onKeyDown, selected } = props;
  const { node, level, setsize, posinset } = row;
  return (
    <div
      role="treeitem"
      aria-level={level}
      aria-setsize={setsize}
      aria-posinset={posinset}
      {...(node.isFile ? {} : { "aria-expanded": props.expanded })}
      aria-selected={selected}
      tabIndex={active ? 0 : -1}
      data-path={rowKey(row)}
      onClick={() => {
        onAction(row);
      }}
      onKeyDown={onKeyDown}
      className={rowClassName(selected)}
      style={indentStyle(level)}
    >
      <GridCells {...gridCellsOf(props)} />
    </div>
  );
};

/** A treeitem row: grid chevron/glyph/name/badges/bar. The collapsed
 * state reads without hover — chevron ▸/▾ plus aria-expanded. The selected
 * row keeps a visible outline plus background, never colour alone. */
export const TreeRow = (props: TreeRowProps): React.JSX.Element => {
  if (props.row.more !== undefined) {
    return <MoreRow {...props} />;
  }
  return <GridRow {...props} />;
};
