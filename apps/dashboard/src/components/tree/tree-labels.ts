/** Tree glyph vocabulary and query highlighting. Colour is always
 * redundant — every glyph ships a screen-reader word. */

import type { FileTreeNode, TreeWorst } from "../../model/file-tree.js";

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

/** Split a name into plain/highlighted runs (case-insensitive, no HTML). */
export const splitHighlight = (
  name: string,
  query: string,
): readonly NameRun[] => {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return [{ start: 0, text: name, hit: false }];
  }
  const lower = name.toLowerCase();
  const runs: NameRun[] = [];
  // eslint-disable-next-line no-restricted-syntax -- forward scan cursor
  let rest = 0;
  for (;;) {
    const at = lower.indexOf(needle, rest);
    if (at === -1) {
      break;
    }
    if (at > rest) {
      runs.push({ start: rest, text: name.slice(rest, at), hit: false });
    }
    runs.push({
      start: at,
      text: name.slice(at, at + needle.length),
      hit: true,
    });
    rest = at + needle.length;
  }
  if (rest < name.length) {
    runs.push({ start: rest, text: name.slice(rest), hit: false });
  }
  return runs.length > 0 ? runs : [{ start: 0, text: name, hit: false }];
};
