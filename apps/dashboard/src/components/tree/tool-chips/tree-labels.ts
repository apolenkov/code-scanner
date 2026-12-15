/** Tree glyph vocabulary and query highlighting. Colour is always
 * redundant — every glyph ships a screen-reader word. */

import type { FileTreeNode, TreeWorst } from "../../../model/file-adapter/file-tree.js";

type GlyphKey = TreeWorst | "unchecked" | "scanning";

export interface Glyph {
  readonly glyph: string;
  readonly label: string;
  readonly classes: string;
}

const MUTED = "text-ink-2";

/** Full glyph vocabulary (brief §2): ◌ stays reserved — every catalog
 * row carries a verdict today, so "not checked" cannot occur yet. */
export const TREE_GLYPHS: Readonly<Record<GlyphKey, Glyph>> = {
  error: { glyph: "!", label: "couldn't check", classes: "text-sev-medium" },
  high: { glyph: "▲", label: "high severity", classes: "text-sev-high" },
  medium: { glyph: "◆", label: "medium severity", classes: "text-sev-medium" },
  low: { glyph: "○", label: "low severity", classes: "text-sev-low" },
  clean: { glyph: "✓", label: "clean", classes: "text-ok" },
  skipped: { glyph: "⊘", label: "skipped", classes: MUTED },
  unchecked: { glyph: "◌", label: "not checked", classes: MUTED },
  scanning: { glyph: "◐", label: "scanning", classes: "text-run" },
};

export const glyphFor = (node: FileTreeNode, scanning: boolean): Glyph =>
  scanning && !node.isFile ? TREE_GLYPHS.scanning : TREE_GLYPHS[node.worst];

interface NameRun {
  readonly start: number;
  readonly text: string;
  readonly hit: boolean;
}

interface RunSearch {
  readonly name: string;
  readonly lower: string;
  readonly needle: string;
  readonly rest: number;
  readonly runs: readonly NameRun[];
}

const collectRuns = ({ name, lower, needle, rest, runs }: RunSearch): readonly NameRun[] => {
  const at = lower.indexOf(needle, rest);
  if (at === -1) {
    return rest < name.length
      ? [...runs, { start: rest, text: name.slice(rest), hit: false }]
      : runs;
  }
  const nextRuns = [
    ...runs,
    ...(at > rest ? [{ start: rest, text: name.slice(rest, at), hit: false }] : []),
    { start: at, text: name.slice(at, at + needle.length), hit: true },
  ];
  return collectRuns({
    name,
    lower,
    needle,
    rest: at + needle.length,
    runs: nextRuns,
  });
};

/** Split a name into plain/highlighted runs (case-insensitive, no HTML). */
export const splitHighlight = (name: string, query: string): readonly NameRun[] => {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return [{ start: 0, text: name, hit: false }];
  }
  const runs = collectRuns({ name, lower: name.toLowerCase(), needle, rest: 0, runs: [] });
  return runs.length > 0 ? runs : [{ start: 0, text: name, hit: false }];
};
