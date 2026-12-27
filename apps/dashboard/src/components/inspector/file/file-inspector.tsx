/** Inspector panel body: file header + finding cards, or a folder
 * summary. Raw values never reach this component. Findings-list keys
 * (j/k/c/Esc) live on the list container, never on `document`, so the
 * catalog's `g`-prefix map stays untouched. */

import { displayPath, type ViewerFinding } from "@codescan/viewer";
import { useEffect, useMemo, useRef, useState } from "react";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import type { ApiFileRow, ContextResponse } from "../../../api/types.js";
import type { ContextSession } from "../../../hooks/catalog/use-finding-context.js";
import { fileChecked } from "../../../model/files/file-checked.js";
import type { FileTreeNode } from "../../../model/files/tree/file-tree.js";
import { pluralize } from "../../../model/format.js";
import type { FindingContextDeps } from "../context/context-part.js";
import { FileHeader } from "./file-header.js";
import { FindingCard } from "./finding-card.js";
import { handleFindingsKeyDown } from "./findings-keys.js";

export interface FileInspectorBase {
  readonly path: string | null;
  readonly row?: ApiFileRow | undefined;
  readonly folder?: FileTreeNode | null | undefined;
  readonly findings: readonly ViewerFinding[];
  readonly onCopied: (message: string) => void;
  readonly onExpandProblems?: (path: string) => void;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
}

/** No context without an api; with an api every context field is required. */
type FileInspectorContext =
  | {
      readonly api?: undefined;
      readonly scanId?: undefined;
      readonly contextAvailable?: undefined;
      readonly headSha?: undefined;
    }
  | {
      readonly api: DashboardApi;
      readonly scanId: string;
      readonly contextAvailable: boolean;
      readonly headSha: string;
    };

type FileInspectorProps = FileInspectorBase & FileInspectorContext;

const TOP_FILES_LIMIT = 5;
/** With this many findings or fewer every card starts open. */
const ALL_OPEN_LIMIT = 3;

const collectFiles = (node: FileTreeNode): readonly FileTreeNode[] => {
  if (node.isFile) {
    return [node];
  }
  return node.children.flatMap(collectFiles);
};

const topFiles = (node: FileTreeNode): readonly FileTreeNode[] =>
  collectFiles(node)
    .toSorted((left, right) => right.findings - left.findings)
    .slice(0, TOP_FILES_LIMIT);

interface FolderSummaryProps {
  readonly folder: FileTreeNode;
  readonly onExpandProblems?: (path: string) => void;
}

const FolderSummary = ({ folder, onExpandProblems }: FolderSummaryProps) => (
  <div className="py-2 text-xs text-ink-2">
    <h3 className="font-mono text-sm text-ink">{displayPath(folder.path)}</h3>
    <p className="mt-1">
      ▲{folder.bySeverity.high} ◆{folder.bySeverity.medium} ○{folder.bySeverity.low} ·{" "}
      {pluralize(folder.files, "file")}
    </p>
    <ul className="mt-1 space-y-0.5 font-mono">
      {topFiles(folder).map((file) => (
        <li key={file.path}>
          {displayPath(file.path)} · {file.findings} {file.findings === 1 ? "finding" : "findings"}
        </li>
      ))}
    </ul>
    {onExpandProblems !== undefined && (
      <button
        type="button"
        onClick={() => {
          onExpandProblems(folder.path);
        }}
        className="mt-2 min-h-6 rounded-[2px] border border-control px-2 py-0.5 text-xs text-ink hover:bg-surface"
      >
        Expand problems here
      </button>
    )}
  </div>
);

const byLine = (findings: readonly ViewerFinding[]): readonly ViewerFinding[] =>
  [...findings].sort((left, right) => (left.span?.startLine ?? 0) - (right.span?.startLine ?? 0));

const contextDepsOf = (
  props: FileInspectorContext,
  session: ContextSession,
): FindingContextDeps | undefined => {
  if (props.api === undefined) {
    return undefined;
  }
  return {
    api: props.api,
    scanId: props.scanId,
    available: props.contextAvailable,
    headSha: props.headSha,
    session,
  };
};

const FindingsList = ({ children }: { readonly children: React.ReactNode }) => {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      handleFindingsKeyDown(list, event);
    };
    list.addEventListener("keydown", onKeyDown);
    return () => {
      list.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  return <div ref={listRef}>{children}</div>;
};

const emptyMessage = (
  row: ApiFileRow | undefined,
  selected: readonly string[] | undefined,
): string => {
  if (row === undefined) return "Check status unavailable for this file.";
  if (row.verdict === "clean" && fileChecked(row, selected)) {
    return "No findings for this file. The streams checked it and found nothing to report.";
  }
  return "This file was not fully checked.";
};

interface FindingsProps {
  readonly row: ApiFileRow | undefined;
  readonly selectedStreams: readonly string[] | undefined;
  readonly path: string;
  readonly findings: readonly ViewerFinding[];
  readonly onCopied: (message: string) => void;
  readonly context?: FindingContextDeps;
}

const InspectorFindings = ({
  row,
  selectedStreams,
  path,
  findings,
  onCopied,
  context,
}: FindingsProps) =>
  findings.length === 0 ? (
    <p className="py-4 text-xs text-ink-2">{emptyMessage(row, selectedStreams)}</p>
  ) : (
    <FindingsList>
      {byLine(findings).map((finding, index) => (
        <FindingCard
          key={finding.id}
          finding={finding}
          selectedPath={path}
          onCopied={onCopied}
          defaultOpen={index === 0 || findings.length <= ALL_OPEN_LIMIT}
          {...(context === undefined ? {} : { context })}
        />
      ))}
    </FindingsList>
  );

interface InspectorFileProps {
  readonly path: string;
  readonly row?: ApiFileRow;
  readonly findings: readonly ViewerFinding[];
  readonly onCopied: (message: string) => void;
  readonly context?: FindingContextDeps;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
}

const InspectorFile = ({
  path,
  row,
  findings,
  onCopied,
  context,
  selectedStreams,
  ossTools,
}: InspectorFileProps) => (
  <div>
    <FileHeader
      path={path}
      {...(row === undefined ? {} : { row })}
      {...(selectedStreams === undefined ? {} : { selectedStreams })}
      {...(ossTools === undefined ? {} : { ossTools })}
    />
    <InspectorFindings
      row={row}
      selectedStreams={selectedStreams}
      path={path}
      findings={findings}
      onCopied={onCopied}
      {...(context === undefined ? {} : { context })}
    />
  </div>
);

const useContextSession = (): ContextSession => {
  const [cache, setCache] = useState<ReadonlyMap<string, ContextResponse>>(() => new Map());
  return useMemo<ContextSession>(
    () => ({
      get: (key) => cache.get(key),
      put: (key, value) => {
        setCache((current) => new Map([...current, [key, value]]));
      },
    }),
    [cache],
  );
};

const EmptyInspector = () => (
  <p className="py-8 text-sm text-ink-2">Select a file in the tree to inspect its findings.</p>
);

const folderSummaryProps = (
  folder: FileTreeNode,
  onExpandProblems: ((path: string) => void) | undefined,
): FolderSummaryProps => ({
  folder,
  ...(onExpandProblems === undefined ? {} : { onExpandProblems }),
});

const inspectorFileProps = (
  props: FileInspectorProps,
  context: FindingContextDeps | undefined,
): InspectorFileProps | null => {
  if (props.path === null) {
    return null;
  }
  return {
    path: props.path,
    findings: props.findings,
    onCopied: props.onCopied,
    ...(props.row === undefined ? {} : { row: props.row }),
    ...(context === undefined ? {} : { context }),
    ...(props.selectedStreams === undefined ? {} : { selectedStreams: props.selectedStreams }),
    ...(props.ossTools === undefined ? {} : { ossTools: props.ossTools }),
  };
};

export const FileInspector = (props: FileInspectorProps): React.JSX.Element => {
  const session = useContextSession();
  const context = contextDepsOf(props, session);
  const fileProps = inspectorFileProps(props, context);
  if (fileProps === null) {
    return <EmptyInspector />;
  }
  if (props.folder !== undefined && props.folder !== null && props.row === undefined) {
    return <FolderSummary {...folderSummaryProps(props.folder, props.onExpandProblems)} />;
  }
  return <InspectorFile {...fileProps} />;
};
