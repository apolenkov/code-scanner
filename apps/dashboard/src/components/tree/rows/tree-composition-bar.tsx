/** Folder file composition: flex segments, text label for screen readers. */

import type { FileTreeNode } from "../../../model/files/tree/file-tree.js";

interface BarSegment {
  readonly count: number;
  readonly classes: string;
}

const compositionLabel = (node: FileTreeNode): string => {
  const parts = [
    { count: node.bySeverity.high, label: "high" },
    { count: node.bySeverity.medium, label: "medium" },
    { count: node.bySeverity.low, label: "low" },
    { count: node.clean, label: "clean" },
    { count: node.errors, label: node.errors === 1 ? "error" : "errors" },
    { count: node.skipped, label: "skipped" },
  ].filter((part) => part.count > 0);
  return parts.length > 0
    ? parts.map((part) => `${String(part.count)} ${part.label}`).join(", ")
    : "empty";
};

const segmentsOf = (node: FileTreeNode): readonly BarSegment[] => [
  {
    count: node.errors,
    classes: "bg-[repeating-linear-gradient(-45deg,var(--sev-medium)_0_2px,transparent_2px_5px)]",
  },
  { count: node.bySeverity.high, classes: "bg-sev-high/60" },
  { count: node.bySeverity.medium, classes: "bg-sev-medium" },
  { count: node.bySeverity.low, classes: "bg-sev-low" },
  {
    count: node.skipped,
    classes: "bg-[repeating-linear-gradient(45deg,var(--ink-2)_0_2px,transparent_2px_5px)]",
  },
  { count: node.clean, classes: "bg-control" },
];

/** Folder file composition: flex segments, text label for screen readers. */
export const CompositionBar = ({ node }: { readonly node: FileTreeNode }): React.JSX.Element => {
  if (node.isFile || node.files === 0) {
    return <span />;
  }
  const segments = segmentsOf(node);
  return (
    <span
      role="img"
      aria-label={compositionLabel(node)}
      className="flex h-1.5 w-[56px] overflow-hidden rounded-full"
    >
      {segments.map((segment) =>
        segment.count > 0 ? (
          <span
            key={segment.classes}
            style={{ flexGrow: segment.count }}
            className={`min-w-[2px] basis-0 ${segment.classes}`}
          />
        ) : null,
      )}
    </span>
  );
};
