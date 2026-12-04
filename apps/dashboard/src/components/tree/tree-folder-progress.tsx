/** Folder scan progress: verdict files over planned files (`◐ 63%` plus
 * a mini-bar while scanning, percent plus a full bar once done). Without
 * a usable plan the row keeps the plain "N checked" label. */

import type { FileTreeNode } from "../../model/file-tree.js";
import { folderPercent } from "../../model/folder-progress.js";

const FULL_PERCENT = 100;

/** Folder scan progress: verdict files over planned files (`◐ 63%` plus
 * a mini-bar while scanning, percent plus a full bar once done). Without
 * a usable plan the row keeps the plain "N checked" label. */
export const FolderProgress = ({
  node,
  planned,
  scanning,
}: {
  readonly node: FileTreeNode;
  readonly planned: number | undefined;
  readonly scanning: boolean;
}) => {
  const percent = folderPercent(node.checked, planned ?? null);
  if (percent === null) {
    return scanning ? (
      <span className="ml-2 text-ink-2">{node.checked} checked</span>
    ) : null;
  }
  return (
    <span className="ml-2 inline-flex items-center gap-1 text-ink-2">
      <span>{scanning ? `◐ ${percent}%` : `${percent}%`}</span>
      <span
        role="img"
        aria-label={`${percent} percent checked`}
        className="hidden h-1 w-14 overflow-hidden rounded-full bg-rule sm:block"
      >
        <span
          className="block h-full bg-run"
          style={{ width: `${Math.min(FULL_PERCENT, percent)}%` }}
        />
      </span>
    </span>
  );
};
