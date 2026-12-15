/** Collapsible glyph vocabulary above the tree. */

export const TreeLegend = (): React.JSX.Element => (
  <details className="mt-2 text-xs text-ink-2">
    <summary className="cursor-pointer font-mono hover:text-ink">Legend</summary>
    <p className="mt-1 font-mono">
      ▲ high ◆ medium ○ low finding · ✓ clean · ! couldn&apos;t check · ⊘ skipped · ◐ scanning ·
      chips AGW Pi GL FIO show each tool&apos;s state per file
    </p>
  </details>
);
