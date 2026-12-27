// Per-file details drawer shared by the portable report and dashboard.
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { ExcerptMode } from "../findings/finding/finding-details.js";
import { piStatusLabel } from "../findings/finding/finding-labels.js";
import { FindingsTable } from "../findings/findings-table.js";
import { displayPath } from "../model/display-path.js";
import { errorSentence, hasErrorWords } from "../model/error-words.js";
import type { ViewerFile, ViewerFinding } from "../model/model.js";
import { piReasonLabel } from "../model/pi-reason.js";
import { VerdictBadge } from "../report/severity-badge.js";

const SKIP_LABELS: Readonly<Record<string, string>> = {
  binary: "Binary file",
  "detector-skip": "A detector skipped this file",
  encoding: "File encoding is not supported",
  missing: "File is missing",
  "pi-not-selected": "Not selected for Pi review",
  size: "File is too large",
  symlink: "Symbolic link",
  submodule: "Git submodule",
  untracked: "File is not tracked by Git",
};

const labelFor = (
  labels: Readonly<Record<string, string>>,
  key: string,
  fallback: string,
): string => (Object.hasOwn(labels, key) ? (labels[key] ?? fallback) : fallback);

/** Never display arbitrary report text as an outcome explanation. */
const outcomeReason = (file: ViewerFile): string | null => {
  if (file.verdict === "skipped") return labelFor(SKIP_LABELS, file.reason, "Unknown skip reason");
  if (file.verdict === "error") {
    if (!hasErrorWords(file.code)) return "Unknown failure reason";
    return errorSentence(file.code);
  }
  return null;
};

const FileOutcome = ({ file }: { readonly file: ViewerFile }) => {
  const reason = outcomeReason(file);
  return reason === null ? null : <p className="mt-2 text-xs text-zinc-400">{reason}</p>;
};

const FileIdentity = ({
  file,
  onClose,
}: {
  readonly file: ViewerFile;
  readonly onClose: () => void;
}) => (
  <div className="flex flex-wrap items-center gap-3">
    <span className="min-w-0 break-all font-mono text-xs text-zinc-200 max-sm:w-full">
      {displayPath(file.path)}
    </span>
    <VerdictBadge verdict={file.verdict} />
    {file.piStatus !== undefined && <VerdictBadge verdict={piStatusLabel(file.piStatus)} />}
    <button
      type="button"
      onClick={onClose}
      className="ml-auto min-h-6 shrink-0 rounded border border-zinc-700 px-2 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800"
    >
      Close
    </button>
  </div>
);

const FileAnalysis = ({ file }: { readonly file: ViewerFile }) =>
  file.piReason === undefined ? null : (
    <p className="mt-2 text-xs text-zinc-400">
      Pi reason: <code>{piReasonLabel(file.piReason)}</code>
    </p>
  );

/** On open: scroll into view and take focus; on close (Escape, close button
 * or another file) return focus to whatever opened it. */
const useDrawerFocus = (path: string) => {
  const ref = useRef<HTMLElement>(null);
  const [opener, setOpener] = useState<Element | null>(null);
  const restoreFocus = useEffectEvent(() => {
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
  useEffect(() => restoreFocus, []);
  useEffect(() => {
    const el = ref.current;
    const active = document.activeElement;
    // Focus that already sits inside the drawer is not an opener: after the
    // first path change the drawer holds focus itself, and capturing it
    // would lose the original trigger for good (focus restore then targets a
    // detached element and does nothing).
    if (active instanceof HTMLElement && !el?.contains(active)) {
      setOpener(active);
    }
    if (el === null) return;
    if ("scrollIntoView" in el) el.scrollIntoView({ block: "start" });
    el.focus({ preventScroll: true });
  }, [path]);
  return ref;
};

const handleDrawerKeyDown = (event: React.KeyboardEvent, onClose: () => void): void => {
  if (event.key === "Escape") {
    // The dashboard also listens for Escape at window level: closing
    // the drawer must not close the surrounding dialog too.
    event.stopPropagation();
    onClose();
  }
};

interface FileDrawerProps {
  readonly file: ViewerFile;
  readonly findings: readonly ViewerFinding[];
  readonly excerptMode: ExcerptMode;
  readonly onClose: () => void;
}

/** Per-file detail drawer used by both the portable report and dashboard. */
export const FileDrawer = (props: FileDrawerProps): React.JSX.Element => {
  const { file, findings, excerptMode, onClose } = props;
  const ref = useDrawerFocus(file.path);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      onKeyDown={(event) => {
        handleDrawerKeyDown(event, onClose);
      }}
      aria-label={`findings for ${displayPath(file.path)}`}
      className="border-t border-zinc-800 px-4 py-3 scroll-mt-16"
    >
      <FileIdentity file={file} onClose={onClose} />
      <FileOutcome file={file} />
      <FileAnalysis file={file} />
      <div className="mt-2">
        <FindingsTable
          groups={[{ key: "", items: findings }]}
          grouped={false}
          excerptMode={excerptMode}
          regionLabel="file findings table"
        />
      </div>
    </aside>
  );
};
