/** Master–detail inspector shell: sticky aside on wide screens,
 * the existing ModalFrame below 1024 px. Selection is `?file=`. */

import type { ViewerFinding } from "@codescan/viewer";
import { useEffect, useState } from "react";

import type { DashboardApi } from "../../api/dashboard-api.js";
import type { ApiFileRow } from "../../api/types.js";
import type { FileTreeNode } from "../../model/file-tree.js";
import { ModalFrame } from "../modal-frame.js";
import { FileInspector } from "./file-inspector.js";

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

const findingsFor = (
  findings: readonly ViewerFinding[],
  path: string,
): readonly ViewerFinding[] =>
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

const InspectorBody = ({
  selected,
  root,
  selectedStreams,
  ossTools,
  rows,
  findings,
  onCopied,
  onExpandProblems,
  api,
  scanId,
  contextAvailable,
  headSha,
}: Omit<InspectorPaneProps, "onClose">) => {
  if (selected === null) {
    return (
      <p className="py-8 text-sm text-ink-2">
        Select a file in the tree to inspect its findings.
      </p>
    );
  }
  const row = rows.find((candidate) => candidate.path === selected);
  const folder = row === undefined ? findNode(root, selected) : undefined;
  return (
    <FileInspector
      key={selected}
      path={selected}
      {...(row === undefined ? {} : { row })}
      {...(selectedStreams === undefined ? {} : { selectedStreams })}
      {...(ossTools === undefined ? {} : { ossTools })}
      folder={folder}
      findings={findingsFor(findings, selected)}
      onCopied={onCopied}
      {...(onExpandProblems === undefined ? {} : { onExpandProblems })}
      {...contextPropsOf({ api, scanId, contextAvailable, headSha })}
    />
  );
};

/** Directory node lookup for folder summaries. */
const findNode = (node: FileTreeNode, path: string): FileTreeNode | null => {
  if (node.path === path) {
    return node;
  }
  for (const child of node.children) {
    const found = findNode(child, path);
    if (found !== null) {
      return found;
    }
  }
  return null;
};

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

export const InspectorPane = (props: InspectorPaneProps) => {
  const wide = useWideScreen();
  return wide ? <WideInspector {...props} /> : <NarrowInspector {...props} />;
};
