// Severity and verdict badges shared by the viewer and dashboard.
/** Severity/verdict badges — the single visual encoding shared by the viewer
 * and the dashboard. Colours come from the shared tokens (tokens.css); shape
 * and glyph carry the meaning too, so nothing depends on colour alone:
 * high = filled + ▲, medium = outline + ◆, low = dashed + ○.
 * Class strings stay literal so the Tailwind single-file build sees them. */

interface Look {
  readonly glyph: string;
  readonly classes: string;
}

const SEVERITY_LOOKS: Readonly<Record<string, Look>> = {
  high: {
    glyph: "▲",
    classes: "border-sev-high bg-sev-high text-bg font-semibold",
  },
  medium: { glyph: "◆", classes: "border-sev-medium text-sev-medium" },
  low: {
    glyph: "○",
    classes: "border-dashed border-sev-low text-sev-low",
  },
};

const VERDICT_LOOKS: Readonly<Record<string, Look>> = {
  flagged: {
    glyph: "⚑",
    classes: "border-sev-high bg-sev-high text-bg font-semibold",
  },
  clean: { glyph: "✓", classes: "border-transparent text-ok" },
  error: { glyph: "✕", classes: "border-sev-medium text-sev-medium" },
  skipped: {
    glyph: "–",
    classes: "border-dashed border-sev-low text-sev-low",
  },
};

const FALLBACK: Look = { glyph: "·", classes: "border-rule text-ink" };

const Badge = ({
  label,
  looks,
}: {
  readonly label: string;
  readonly looks: Readonly<Record<string, Look>>;
}) => {
  const look = looks[label] ?? FALLBACK;
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] border px-1.5 py-0.5 font-mono text-xs leading-none ${look.classes}`}
    >
      <span aria-hidden="true">{look.glyph}</span>
      {label}
    </span>
  );
};

export const SeverityBadge = ({ severity }: { readonly severity: string }): React.JSX.Element => (
  <Badge label={severity} looks={SEVERITY_LOOKS} />
);

export const VerdictBadge = ({ verdict }: { readonly verdict: string }): React.JSX.Element => (
  <Badge label={verdict} looks={VERDICT_LOOKS} />
);
