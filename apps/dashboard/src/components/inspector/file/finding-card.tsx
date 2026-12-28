/** One finding as a native details accordion: Why first, Found (mask or
 * loaded value), an explicit Show-in-context window, Do, then technical
 * details. Context lines live in hook memory plus a file-view session map —
 * collapsing the card resets them out of the DOM. */

import { findingKindLabel, SeverityBadge, type ViewerFinding } from "@codescan/viewer";
import { useState } from "react";

import { explainKind } from "../../../model/files/finding-explain.js";
import { writeClipboard } from "../../copy-path/copy-path.js";
import { ContextPart, type FindingContextDeps } from "../context/context-part.js";
import { FoundLine } from "../context/found-line.js";
import { TechnicalDetails } from "./finding-technical.js";

const lineOf = (finding: ViewerFinding): number | undefined => finding.span?.startLine;

const lineLabel = (finding: ViewerFinding): string => {
  const span = finding.span;
  if (span === undefined) {
    return "File-level";
  }
  if (span.startLine === span.endLine) {
    return `L${String(span.startLine)}`;
  }
  return `L${String(span.startLine)}–L${String(span.endLine)}`;
};

const targetPath = (finding: ViewerFinding, selected: string | undefined): string =>
  selected ?? finding.paths[0] ?? "unknown file";

const copyTarget = (finding: ViewerFinding, selected: string | undefined): string => {
  const path = targetPath(finding, selected);
  return finding.span === undefined ? path : `${path}:${String(finding.span.startLine)}`;
};

const COPY_MESSAGES = {
  copied: "Copied",
  unavailable: "Copy unavailable in this browser",
  failed: "Copy failed",
} as const;

const copyPathLine = async (
  finding: ViewerFinding,
  selected: string | undefined,
  onCopied: (message: string) => void,
): Promise<void> => {
  const outcome = await writeClipboard(copyTarget(finding, selected));
  onCopied(COPY_MESSAGES[outcome]);
};

const CardSummary = ({ finding }: { readonly finding: ViewerFinding }) => (
  <summary
    data-finding-summary
    className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1"
  >
    <SeverityBadge severity={finding.severity} />
    <span className="text-sm font-medium text-ink">{findingKindLabel(finding.kind)}</span>
    <span className="font-mono text-xs text-ink-2">{lineLabel(finding)}</span>
    <span className="rounded-full border border-rule px-1.5 py-px text-xs text-ink-2">
      {finding.confidence} confidence
    </span>
  </summary>
);

const DoLine = ({ text }: { readonly text: string }) => (
  <p className="mt-1 text-xs">
    <span className="text-ink-2">Do </span>
    <span className="text-ink">{text}</span>
  </p>
);

const CopyPathLineButton = ({
  finding,
  selectedPath,
  onCopied,
}: {
  readonly finding: ViewerFinding;
  readonly selectedPath?: string | undefined;
  readonly onCopied: (message: string) => void;
}) => (
  <button
    type="button"
    onClick={() => void copyPathLine(finding, selectedPath, onCopied)}
    className="mt-2 min-h-6 rounded-[2px] border border-control px-2 py-0.5 font-mono text-xs text-ink hover:bg-surface"
  >
    Copy path:line
  </button>
);

const syncDetailsOpen = (
  event: React.SyntheticEvent<HTMLDetailsElement>,
  setOpen: (open: boolean) => void,
): void => {
  if (event.target === event.currentTarget) {
    setOpen(event.currentTarget.open);
  }
};

const CardContext = ({
  finding,
  selectedPath,
  context,
  open,
}: {
  readonly finding: ViewerFinding;
  readonly selectedPath?: string | undefined;
  readonly context: FindingContextDeps;
  readonly open: boolean;
}) => {
  const line = lineOf(finding);
  if (line === undefined) {
    return null;
  }
  return (
    <div className="mt-1">
      <ContextPart
        deps={context}
        finding={finding}
        path={targetPath(finding, selectedPath)}
        line={line}
        open={open}
      />
    </div>
  );
};

interface FindingCardProps {
  readonly finding: ViewerFinding;
  /** Inspector-selected file of a deduped finding; context and copy act
   * on it instead of the first path. */
  readonly selectedPath?: string | undefined;
  readonly onCopied: (message: string) => void;
  readonly context?: FindingContextDeps;
  readonly defaultOpen?: boolean;
}

export const FindingCard = ({
  finding,
  selectedPath,
  onCopied,
  context,
  defaultOpen,
}: FindingCardProps): React.JSX.Element => {
  const [open, setOpen] = useState(defaultOpen ?? false);
  return (
    <details
      open={open}
      onToggle={(event) => {
        syncDetailsOpen(event, setOpen);
      }}
      data-finding-card
      data-finding-id={finding.id}
      className="border-b border-rule py-2 last:border-b-0"
    >
      <CardContent
        finding={finding}
        selectedPath={selectedPath}
        context={context}
        open={open}
        onCopied={onCopied}
      />
    </details>
  );
};

interface CardContentProps {
  readonly finding: ViewerFinding;
  readonly selectedPath?: string | undefined;
  readonly context?: FindingContextDeps | undefined;
  readonly open: boolean;
  readonly onCopied: (message: string) => void;
}

const CardContent = ({ finding, selectedPath, context, open, onCopied }: CardContentProps) => {
  const explained = explainKind(finding.kind, finding.detectors[0]);
  return (
    <>
      <CardSummary finding={finding} />
      <p className="mt-1 text-sm text-ink">{explained.why}</p>
      {context !== undefined && lineOf(finding) !== undefined ? (
        <CardContext finding={finding} selectedPath={selectedPath} context={context} open={open} />
      ) : (
        <FoundLine finding={finding} value={null} loaded={false} />
      )}
      <DoLine text={explained.fix} />
      <TechnicalDetails finding={finding} selectedPath={selectedPath} />
      <CopyPathLineButton finding={finding} selectedPath={selectedPath} onCopied={onCopied} />
    </>
  );
};
