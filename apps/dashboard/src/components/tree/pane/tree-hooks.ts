/** Pane-private hooks: memoized tree model, row activation, roving
 * focus, element registry and keyboard wiring. */

import { useDeferredValue, useMemo } from "react";

import type { TreeState } from "../../../hooks/tree/use-tree-state.js";
import { useTreeState } from "../../../hooks/tree/use-tree-state.js";
import { buildFileTree, toTreeEntries } from "../../../model/files/tree/file-tree.js";
import { countPlannedByFolder } from "../../../model/files/tree/folder-progress.js";
import type { VisibleRow } from "../../../model/files/tree/tree-visible.js";
import {
  type FailedTool,
  flattenVisible,
  type TreeFilter,
} from "../../../model/files/tree/tree-visible.js";

type Findings = readonly {
  readonly paths: readonly string[];
  readonly severity: string;
}[];

/** Memoized tree model plus its open-state behind one hook. */
export const useTreeModel = (
  scanId: string,
  files: readonly { readonly path: string; readonly verdict: string }[],
  findings: Findings,
): {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly state: TreeState;
} => {
  const entries = useMemo(() => toTreeEntries(files, findings), [files, findings]);
  const root = useMemo(() => buildFileTree(entries), [entries]);
  const state = useTreeState({ scanId, root });
  return { root, state };
};

interface VisibleRowsInput {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly open: TreeState["open"];
  readonly filter: TreeFilter;
  readonly query: string;
  readonly folder?: string;
  readonly shown: TreeState["shown"];
  readonly failedTool?: FailedTool | null;
  readonly ossTools?: readonly string[];
}

/** Flat visible rows, deferred so a live catalog swap never blocks input. */
export const useVisibleRows = ({
  root,
  open,
  filter,
  query,
  folder,
  shown,
  failedTool,
  ossTools,
}: VisibleRowsInput): VisibleRow[] => {
  const rows = useMemo(
    () =>
      flattenVisible({
        root,
        open,
        filter,
        query,
        shown,
        ...(folder === undefined ? {} : { folder }),
        ...(failedTool === undefined ? {} : { failedTool }),
        ...(ossTools === undefined ? {} : { ossTools }),
      }),
    [root, open, filter, query, folder, shown, failedTool, ossTools],
  );
  return useDeferredValue(rows);
};

interface ReadyExtrasInput {
  readonly query: string;
  readonly plannedPaths: readonly string[] | undefined;
  readonly plannedTruncated: boolean | undefined;
  readonly selectedStreams: readonly string[] | undefined;
  readonly truncated: boolean | undefined;
  readonly ossTools?: readonly string[] | undefined;
}

export interface ReadyExtras {
  readonly deferredQuery: string;
  readonly plannedByFolder: ReadonlyMap<string, number> | null;
  readonly selectedStreams: readonly string[] | undefined;
  readonly truncated: true | undefined;
  readonly ossTools: readonly string[] | undefined;
}

/** Deferred query plus planned-scope map for the ready pane. */
export const useReadyExtras = ({
  query,
  plannedPaths,
  plannedTruncated,
  selectedStreams,
  truncated,
  ossTools,
}: ReadyExtrasInput): ReadyExtras => ({
  deferredQuery: useDeferredValue(query),
  plannedByFolder: usePlannedMap(plannedPaths, plannedTruncated),
  selectedStreams,
  truncated: truncated === true ? true : undefined,
  ossTools,
});

interface PaneFiltersInput {
  readonly controlledFilter: TreeFilter | undefined;
  readonly controlledOnFilterChange: ((filter: TreeFilter) => void) | undefined;
  readonly controlledFailedTool: FailedTool | null | undefined;
  readonly controlledOnFailedToolChange: ((tool: FailedTool | null) => void) | undefined;
  readonly state: TreeState;
}

export interface PaneFilters {
  readonly filter: TreeFilter;
  readonly onFilterChange: (filter: TreeFilter) => void;
  readonly failedTool: FailedTool | null;
  readonly onFailedToolChange: (tool: FailedTool | null) => void;
}

/** Effective tree filters: controlled props win over the shared state. */
export const usePaneFilters = ({
  controlledFilter,
  controlledOnFilterChange,
  controlledFailedTool,
  controlledOnFailedToolChange,
  state,
}: PaneFiltersInput): PaneFilters => ({
  filter: controlledFilter ?? state.filter,
  onFilterChange: controlledOnFilterChange ?? state.setFilter,
  failedTool: controlledFailedTool ?? state.failedTool,
  onFailedToolChange: controlledOnFailedToolChange ?? state.setFailedTool,
});

/** Planned files per folder; null without a complete plan (absent,
 * truncated, or 404 upstream) — then rows show no percent. */
const usePlannedMap = (
  plannedPaths: readonly string[] | undefined,
  plannedTruncated: boolean | undefined,
): ReadonlyMap<string, number> | null =>
  useMemo(
    () =>
      plannedPaths === undefined || plannedTruncated === true
        ? null
        : countPlannedByFolder(plannedPaths),
    [plannedPaths, plannedTruncated],
  );
