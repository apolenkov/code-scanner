/** Master–detail inspector shell: sticky aside on wide screens,
 * the existing ModalFrame below 1024 px. Selection is `?file=`. */

import type { ViewerFinding } from "@codescan/viewer";
import { useEffect, useState } from "react";

import type { DashboardApi } from "../../../api/api-context/dashboard-api.js";
import type { ApiFileRow } from "../../../api/types.js";
import type { FileTreeNode } from "../../../model/file-adapter/file-tree.js";
import { ModalFrame } from "../../live-region/modal-frame.js";
import type { FileInspectorBase } from "../context-block/file-inspector.js";
import { FileInspector } from "../context-block/file-inspector.js";

const WIDE_QUERY = "(min-width: 1024px)";

/** Media query for the wide form; null where matchMedia is absent. */
const wideQuery = (): MediaQueryList | null =>
  typeof window === "undefined" || typeof window.matchMedia !== "function"
    ? null
    : window.matchMedia(WIDE_QUERY);

/** Viewport gate for the two inspector forms (aside vs dialog). */
const useWideScreen = (): boolean => {
  const [wide, setWide] = useState(() => wideQuery()?.matches ?? true);
  useEffect(() => {
    const query = wideQuery();
    if (query === null) {
      return;
    }
    const onChange = (event: MediaQueryListEvent): void => {
      setWide(event.matches);
    };
    query.addEventListener("change", onChange);
    return () => {
      query.removeEventListener("change", onChange);
    };
  }, []);
  return wide;
};

interface InspectorPaneProps {
  readonly selected: string | null;
  /** Shared tree from the master–detail shell; folder summaries read it. */
  readonly root: FileTreeNode;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
  readonly rows: readonly ApiFileRow[];
  readonly findings: readonly ViewerFinding[];
  readonly onClose: () => void;
  readonly onCopied: (message: string) => void;
  readonly onExpandProblems?: (path: string) => void;
  readonly api?: DashboardApi;
  readonly scanId?: string;
  readonly contextAvailable?: boolean;
  readonly headSha?: string;
}

const findingsFor = (findings: readonly ViewerFinding[], path: string): readonly ViewerFinding[] =>
  findings.filter((finding) => finding.paths.includes(path));

const contextPropsOf = ({
  api,
  scanId,
  contextAvailable,
  headSha,
}: {
  readonly api: DashboardApi | undefined;
  readonly scanId: string | undefined;
  readonly contextAvailable: boolean | undefined;
  readonly headSha: string | undefined;
}) =>
  api === undefined ||
  scanId === undefined ||
  contextAvailable === undefined ||
  headSha === undefined
    ? undefined
    : { api, scanId, contextAvailable, headSha };

type InspectorBodyProps = Omit<InspectorPaneProps, "onClose">;

const folderAt = (
  root: FileTreeNode,
  selected: string,
  row: ApiFileRow | undefined,
): FileTreeNode | null | undefined => (row === undefined ? findNode(root, selected) : undefined);

const fileInspectorPropsOf = (props: InspectorBodyProps, selected: string): FileInspectorBase => {
  const row = props.rows.find((candidate) => candidate.path === selected);
  return {
    path: selected,
    folder: folderAt(props.root, selected, row),
    findings: findingsFor(props.findings, selected),
    onCopied: props.onCopied,
    ...(row === undefined ? {} : { row }),
    ...(props.selectedStreams === undefined ? {} : { selectedStreams: props.selectedStreams }),
    ...(props.ossTools === undefined ? {} : { ossTools: props.ossTools }),
    ...(props.onExpandProblems === undefined ? {} : { onExpandProblems: props.onExpandProblems }),
  };
};

const InspectorBody = (props: InspectorBodyProps) => {
  if (props.selected === null) {
    return (
      <p className="py-8 text-sm text-ink-2">Select a file in the tree to inspect its findings.</p>
    );
  }
  const base = fileInspectorPropsOf(props, props.selected);
  const context = contextPropsOf({
    api: props.api,
    scanId: props.scanId,
    contextAvailable: props.contextAvailable,
    headSha: props.headSha,
  });
  return context === undefined ? (
    <FileInspector key={props.selected} {...base} />
  ) : (
    <FileInspector key={props.selected} {...base} {...context} />
  );
};

/** Directory node lookup for folder summaries. */
const findNode = (node: FileTreeNode, path: string): FileTreeNode | null =>
  node.path === path
    ? node
    : (node.children.map((child) => findNode(child, path)).find((found) => found !== null) ?? null);

const WideInspector = (props: InspectorPaneProps) => (
  <aside
    aria-label="Inspector"
    className="overflow-auto overscroll-contain lg:sticky lg:top-14 lg:max-h-[calc(100dvh-4rem)]"
  >
    <InspectorBody {...props} />
  </aside>
);

const NarrowInspector = (props: InspectorPaneProps) => {
  if (props.selected === null) {
    return null;
  }
  return (
    <ModalFrame label={`Inspector: ${props.selected}`} onClose={props.onClose}>
      {/* ModalFrame is only a dimmed backdrop: the panel must be opaque and
          full width, or the page shows through and the button collapses. */}
      <div
        data-testid="inspector-panel"
        className="min-h-[calc(100dvh-6rem)] w-full max-w-2xl bg-bg px-4 pb-6 pt-3"
      >
        <button
          type="button"
          onClick={props.onClose}
          className="mb-3 min-h-11 shrink-0 whitespace-nowrap rounded-[2px] border border-control px-3 py-1 text-xs text-ink hover:bg-surface"
        >
          ← Files
        </button>
        <InspectorBody {...props} />
      </div>
    </ModalFrame>
  );
};

export const InspectorPane = (props: InspectorPaneProps): React.JSX.Element => {
  const wide = useWideScreen();
  return wide ? <WideInspector {...props} /> : <NarrowInspector {...props} />;
};
