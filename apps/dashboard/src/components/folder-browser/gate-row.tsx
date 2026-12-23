/** One gate row: glyph+word, waiting files, plain-word reason, the row's
 * buttons and its failure alert. Split from gate-lanes.tsx for the lint
 * file budget. */

import type { GateDto, ScanStatus } from "../../api/types.js";
import type { GateActions, GateRowUi } from "../../hooks/poll-delay/use-gate-actions.js";
import { pluralize } from "../../model/file-adapter/format.js";
import { canSkipStream, type GateLane, gateLaneOf } from "../../model/gate-lanes/gate-lanes.js";

const GATE_BUTTON_CLASS =
  "rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-surface";

const GLYPH_TONE: Readonly<Record<GateDto["state"], string>> = {
  running: "text-run",
  ok: "text-ok",
  errors: "text-sev-medium",
  skipped: "text-ink-2",
  "awaiting-finish": "text-ink-2",
  retrying: "text-run",
};

const failedTitle = (failed: GateRowUi["failed"]): string =>
  failed === "skip" ? "Skip failed" : "Retry failed";

const waitingOf = (lane: GateLane): string | null => {
  if (
    lane.pendingFiles <= 0 ||
    (lane.state !== "running" && lane.state !== "retrying" && lane.state !== "awaiting-finish")
  ) {
    return null;
  }
  return `${pluralize(lane.pendingFiles, "file")} waiting`;
};

const GateActionButton = ({
  busy,
  busyLabel,
  onClick,
  children,
}: {
  readonly busy: boolean;
  readonly busyLabel: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) => (
  <button
    type="button"
    className={GATE_BUTTON_CLASS}
    aria-busy={busy || undefined}
    onClick={onClick}
  >
    {busy ? busyLabel : children}
  </button>
);

interface PairProps {
  readonly lane: GateLane;
  readonly skippable: boolean;
  readonly row: GateRowUi;
  readonly onRetry: () => void;
  readonly onSkip: () => void;
}

const RetrySkipPair = ({ lane, skippable, row, onRetry, onSkip }: PairProps) => {
  if (!lane.canRetry && !skippable) {
    return null;
  }
  return (
    <p className="flex flex-wrap gap-2">
      {lane.canRetry && (
        <GateActionButton busy={row.mode === "retrying"} busyLabel="Retrying…" onClick={onRetry}>
          Retry
        </GateActionButton>
      )}
      {skippable && (
        <GateActionButton busy={row.mode === "skipping"} busyLabel="Skipping…" onClick={onSkip}>
          Skip
        </GateActionButton>
      )}
    </p>
  );
};

const RowButtons = ({ lane, skippable, row, onRetry, onSkip }: PairProps) => (
  <RetrySkipPair lane={lane} skippable={skippable} row={row} onRetry={onRetry} onSkip={onSkip} />
);

export interface GateRowProps {
  readonly stream: string;
  readonly gate: GateDto;
  readonly status: ScanStatus;
  readonly stalled: boolean;
  readonly actions: GateActions;
  readonly interrupted?: boolean;
}

const RowHeading = ({
  lane,
  stalled,
}: {
  readonly lane: ReturnType<typeof gateLaneOf>;
  readonly stalled: boolean;
}) => (
  <p className="inline-flex items-center gap-1 text-ink">
    <span aria-hidden="true" className={GLYPH_TONE[lane.state]}>
      {lane.glyph}
    </span>
    {lane.stream} · {lane.word}
    {stalled && <span className="text-ink-2">· stalled</span>}
  </p>
);

export const GateRow = (props: GateRowProps): React.JSX.Element => {
  const { stream, gate, status, stalled, actions, interrupted = false } = props;
  const lane = gateLaneOf(stream, gate, status);
  const row = actions.rowOf(stream);
  const waiting = waitingOf(lane);
  return (
    <li className="space-y-1 py-1">
      <RowHeading lane={lane} stalled={stalled} />
      {waiting !== null && <p className="tabular-nums text-ink-2">{waiting}</p>}
      {lane.detail !== undefined && <p className="text-xs text-ink">{lane.detail}</p>}
      <RowButtons
        lane={lane}
        skippable={canSkipStream({ gate, status, stalled, interrupted })}
        row={row}
        onRetry={() => {
          actions.runRetry(stream);
        }}
        onSkip={() => {
          actions.runSkip(stream);
        }}
      />
      {row.error !== null && (
        <p role="alert" className="text-xs text-accent">
          {failedTitle(row.failed)}: {row.error}. The gate is unchanged.
        </p>
      )}
    </li>
  );
};

export const FinishBlock = ({
  label,
  finishing,
  error,
  onFinish,
}: {
  readonly label: string | undefined;
  readonly finishing: boolean;
  readonly error: string | null;
  readonly onFinish: () => void;
}): React.JSX.Element | null => {
  if (label === undefined) {
    return null;
  }
  return (
    <>
      <p className="mt-1 flex flex-wrap items-center gap-2">
        <GateActionButton busy={finishing} busyLabel="Finishing…" onClick={onFinish}>
          {label}
        </GateActionButton>
      </p>
      {error !== null && (
        <p role="alert" className="text-xs text-accent">
          Finish failed: {error}. The gate is unchanged.
        </p>
      )}
    </>
  );
};
