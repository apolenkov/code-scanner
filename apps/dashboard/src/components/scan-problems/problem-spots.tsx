import { displayPath } from "@codescan/viewer";
import { useEffect } from "react";

import type { ApiFileRow } from "../../api/types.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import {
  clearAgwAuthFailed,
  markAgwAuthFailed,
  readAgwAuthFailure,
} from "../../hooks/scan-form/use-stream-memory.js";
import { groupSpots, type SpotGroup } from "../../model/errors/spot-groups.js";
import type { UrlState } from "../../model/url-state.js";

/** Files the scanners could not check, grouped by (stream, code):
 * one headline per group instead of one row per file. Renders nothing
 * without errors. */

const FileButton = ({
  row,
  setUrl,
}: {
  readonly row: ApiFileRow;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <li className="flex flex-wrap items-baseline gap-x-3 font-mono text-xs">
    <button
      type="button"
      onClick={() => {
        setUrl({ file: row.path }, "push");
      }}
      className="break-all rounded-[2px] text-left text-ink hover:text-accent"
    >
      {displayPath(row.path)}
    </button>
  </li>
);

const GroupFiles = ({
  group,
  setUrl,
}: {
  readonly group: SpotGroup;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <details className="mt-1">
    <summary className="cursor-pointer font-mono text-xs text-ink-2">
      {group.files.length} {group.files.length === 1 ? "file" : "files"} — show in the tree below
    </summary>
    <ul className="mt-1 space-y-1">
      {group.files.map((row) => (
        <FileButton key={row.path} row={row} setUrl={setUrl} />
      ))}
    </ul>
  </details>
);

const SpotGroupRow = ({
  group,
  setUrl,
}: {
  readonly group: SpotGroup;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <li className="space-y-1">
    <p className="text-sm text-ink">{group.headline}</p>
    <p className="text-xs text-ink-2">
      {group.words.why}. {group.words.fix}
    </p>
    <p>
      <code className="rounded-[2px] bg-surface px-1 font-mono text-xs text-ink-2">
        {group.code}
      </code>
    </p>
    <GroupFiles group={group} setUrl={setUrl} />
  </li>
);

const useAgwAuthFlag = (
  groups: readonly SpotGroup[],
  total: number,
  scan: { readonly id: string; readonly at: number },
): void => {
  useEffect(() => {
    if (total === 0) return;
    const allAgwAuth = groups.some(
      (group) =>
        group.stream === "agw" && group.code === "agw-auth" && group.files.length === total,
    );
    // The flag names the scan it came from: a fresher scan without
    // agw-auth clears a stale one instead of inheriting its warning.
    if (allAgwAuth) {
      markAgwAuthFailed({ scanId: scan.id, at: scan.at });
      return;
    }
    const stored = readAgwAuthFailure();
    if (stored !== undefined && scan.at > stored.at) clearAgwAuthFailed();
  }, [groups, total, scan]);
};

const SpotGroupList = ({
  groups,
  setUrl,
}: {
  readonly groups: readonly SpotGroup[];
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <ul className="mt-2 space-y-3">
    {groups.map((group) => (
      <SpotGroupRow key={`${group.stream}␟${group.code}`} group={group} setUrl={setUrl} />
    ))}
  </ul>
);

interface ProblemSpotsProps {
  readonly files: readonly ApiFileRow[];
  readonly totalFiles?: number;
  readonly scanId: string;
  readonly scannedAt: number;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly onShowErrors: () => void;
}

export const ProblemSpots = (props: ProblemSpotsProps): React.JSX.Element | null => {
  const total = props.totalFiles ?? props.files.length;
  const groups = groupSpots(props.files, total);
  useAgwAuthFlag(groups, total, { id: props.scanId, at: props.scannedAt });
  if (groups.length === 0) {
    return null;
  }
  return (
    <section aria-label="problem spots" className="border-b border-rule py-3">
      <h2 className="text-base text-ink">Problem spots</h2>
      <SpotGroupList groups={groups} setUrl={props.setUrl} />
      <p className="mt-2 font-mono text-xs text-ink-2">
        <a
          href="#file-tree"
          onClick={props.onShowErrors}
          className="rounded-[2px] text-ink underline hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          show errors in the file tree
        </a>
      </p>
    </section>
  );
};
