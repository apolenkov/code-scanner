import type { ScanStatus } from "../../api/types.js";
import type { RunOutcome } from "../../model/progress/run/run-outcome.js";

/** Scan-status badges. Severity badges (viewer) are square-cornered; status
 * badges are round pills with a state glyph, so a scan status is never
 * mistaken for a finding severity. Colour is redundant: glyph + label. */

const BASE =
  "inline-flex items-center gap-1 max-sm:wrap-anywhere sm:whitespace-nowrap rounded-full border px-2 py-0.5 text-xs leading-none";

interface Look {
  readonly glyph: string;
  readonly classes: string;
}

const NEUTRAL = "border-rule text-ink-2";
const STOPPED_TONE = "border-control text-ink";
const FAILED_PILL = "border-sev-high bg-sev-high font-semibold text-bg";

const LOOKS: Readonly<Record<string, Look>> = {
  running: { glyph: "●", classes: "border-run text-run" },
  completed: { glyph: "?", classes: NEUTRAL },
  "stopped-manual": { glyph: "■", classes: STOPPED_TONE },
  "stopped-deadline": { glyph: "◷", classes: STOPPED_TONE },
  failed: { glyph: "✕", classes: FAILED_PILL },
  interrupted: { glyph: "!", classes: "border-sev-medium text-sev-medium" },
};

const FALLBACK: Look = { glyph: "·", classes: NEUTRAL };

const STATUS_LABELS: Readonly<Record<string, string>> = {
  running: "running",
  completed: "completed",
  "stopped-manual": "stopped · manual",
  "stopped-deadline": "stopped · deadline",
  failed: "failed",
};

const OUTCOME_CLASSES: Readonly<Record<RunOutcome["kind"], string>> = {
  completed: "border-rule text-ok",
  waiting: NEUTRAL,
  unverified: NEUTRAL,
  "completed-with-errors": "border-sev-medium text-sev-medium",
  "nothing-checked": FAILED_PILL,
  skipped: NEUTRAL,
  stopped: STOPPED_TONE,
  failed: FAILED_PILL,
  running: "border-run text-run",
};

/** Honest outcome badge (coverage-aware), never the raw history status.
 * History rows use it whenever `ApiScanSummary.coverage` is present and
 * fall back to `StatusBadge` on older servers. */
export const OutcomeBadge = ({
  outcome,
}: {
  readonly outcome: Pick<RunOutcome, "kind" | "glyph" | "label">;
}): React.JSX.Element => (
  <span className={`${BASE} ${OUTCOME_CLASSES[outcome.kind]}`}>
    <span aria-hidden="true">{outcome.glyph}</span>
    {outcome.label}
  </span>
);

export const StatusBadge = ({
  status,
  interrupted = false,
}: {
  readonly status: ScanStatus;
  /** Server-observed dead lease on a running row (crash residue). */
  readonly interrupted?: boolean;
}): React.JSX.Element => {
  const orphaned = interrupted && status === "running";
  const label = orphaned ? "interrupted" : (STATUS_LABELS[status] ?? status);
  const look = orphaned ? LOOKS.interrupted : LOOKS[status];
  const { glyph, classes } = look ?? FALLBACK;
  return (
    <span className={`${BASE} ${classes}`}>
      <span aria-hidden="true">{glyph}</span>
      {label}
    </span>
  );
};
