import type { RefObject } from "react";

import type { DriftInfo, StreamOption } from "../../api/types.js";
import type {
  AddStreamView,
  ConfirmStep,
  DialogState,
} from "../../hooks/scan-detail/streams/use-add-stream.js";
import { hasDrift } from "../../model/scan/scan-request.js";

/** Presentational steps of the add-stream dialog: the stream picker, the
 * drift confirm panel and the starting/error notices. Stateless — every
 * prop comes from the useAddStream state machine. */

const ACTION_CLASS = "rounded-[2px] border border-rule px-2 py-1 text-xs text-ink hover:bg-surface";

const DriftSummary = ({ drift }: { readonly drift: DriftInfo }) =>
  !hasDrift(drift) ? (
    <p className="text-xs text-ink-2">
      The worktree matches the scan — HEAD is still {drift.headThen ?? "unknown"}.
    </p>
  ) : (
    <div className="text-xs text-ink-2">
      <p>
        The worktree drifted since this scan: HEAD {drift.headThen ?? "unknown"} →{" "}
        {drift.headNow ?? "unknown"}.
      </p>
      <p className="mt-1 font-mono">
        +{drift.filesAdded} added · −{drift.filesRemoved} removed · {drift.filesModified} modified
      </p>
      <p className="mt-1">
        The stream runs against the scan's stored file set using current file content. Findings from
        older content are excluded.
      </p>
    </div>
  );

interface ConfirmPanelProps {
  readonly pending: ConfirmStep;
  readonly busy: boolean;
  readonly confirmRef: RefObject<HTMLButtonElement | null>;
  readonly onConfirm: (pending: ConfirmStep) => void;
  readonly onBack: () => void;
}

interface ConfirmActionsProps {
  readonly pending: ConfirmStep;
  readonly drifted: boolean;
  readonly busy: boolean;
  readonly confirmRef: RefObject<HTMLButtonElement | null>;
  readonly onConfirm: (pending: ConfirmStep) => void;
  readonly onBack: () => void;
}

const ConfirmActions = ({
  pending,
  drifted,
  busy,
  confirmRef,
  onConfirm,
  onBack,
}: ConfirmActionsProps) => (
  <div className="mt-3 flex gap-2">
    <button
      ref={confirmRef}
      type="button"
      disabled={busy}
      onClick={() => {
        onConfirm(pending);
      }}
      className={`${ACTION_CLASS} border-accent text-accent`}
    >
      {drifted ? "Run anyway" : `Run ${pending.option.label}`}
    </button>
    <button type="button" className={ACTION_CLASS} onClick={onBack}>
      back
    </button>
  </div>
);

const ConfirmPanel = ({ pending, busy, confirmRef, onConfirm, onBack }: ConfirmPanelProps) => {
  const drifted = pending.drift !== null && hasDrift(pending.drift);
  return (
    <div className="mt-3">
      <p className="text-xs text-ink">
        {pending.option.label} will run on this scan's stored file set and merge into the catalog.
      </p>
      {pending.drift !== null && (
        <div className="mt-2 border border-dashed border-accent p-2">
          <DriftSummary drift={pending.drift} />
        </div>
      )}
      <ConfirmActions
        pending={pending}
        drifted={drifted}
        busy={busy}
        confirmRef={confirmRef}
        onConfirm={onConfirm}
        onBack={onBack}
      />
    </div>
  );
};

interface PickStepProps {
  readonly options: readonly StreamOption[];
  readonly busy: boolean;
  readonly onPick: (option: StreamOption) => void;
}

const PickStep = ({ options, busy, onPick }: PickStepProps) => (
  <ul className="mt-3 space-y-1">
    {options.map((option) => (
      <li key={option.id}>
        <button
          type="button"
          disabled={busy || option.preflight?.ok === false}
          onClick={() => {
            onPick(option);
          }}
          className={`${ACTION_CLASS} w-full text-left`}
        >
          {option.label}
          <span className="ml-2 font-mono text-xs text-ink-2">{option.id}</span>
          {option.preflight?.ok === false && (
            <span className="ml-2 text-xs text-ink-2">
              — {option.preflight.reason ?? "preflight failed"}
            </span>
          )}
        </button>
      </li>
    ))}
    {options.length === 0 && (
      <li className="text-xs text-ink-2">Every stream already ran on this scan.</li>
    )}
  </ul>
);

const StepBody = ({ state, options, confirmRef, pick, confirm, reset }: DialogStepProps) => (
  <>
    {state.step.name === "pick" && (
      <PickStep options={options} busy={state.busy} onPick={(option) => void pick(option)} />
    )}
    {state.step.name === "confirm" && (
      <ConfirmPanel
        pending={state.step.pending}
        busy={state.busy}
        confirmRef={confirmRef}
        onConfirm={(pending) => void confirm(pending)}
        onBack={reset}
      />
    )}
    {state.step.name === "starting" && (
      <p className="mt-3 text-xs text-ink-2">starting {state.step.option.label}…</p>
    )}
  </>
);

interface DialogBodyProps {
  readonly state: DialogState;
  readonly options: readonly StreamOption[];
  readonly confirmRef: AddStreamView["confirmRef"];
  readonly pick: AddStreamView["pick"];
  readonly confirm: AddStreamView["confirm"];
  readonly reset: () => void;
  readonly onClose: () => void;
  readonly onOpenScan: (scanId: string) => void;
}

type DialogStepProps = Omit<DialogBodyProps, "onClose" | "onOpenScan">;

interface OpenItLinkProps {
  readonly scanId: string;
  readonly onOpenScan: (scanId: string) => void;
}

const isPlainClick = (event: React.MouseEvent): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

const OpenItLink = ({ scanId, onOpenScan }: OpenItLinkProps) => (
  <>
    {" or "}
    <a
      href={`?scan=${encodeURIComponent(scanId)}`}
      onClick={(event) => {
        if (!isPlainClick(event)) {
          return;
        }
        event.preventDefault();
        onOpenScan(scanId);
      }}
      className="underline underline-offset-2"
    >
      open it
    </a>
    .
  </>
);

const DialogError = ({ state, onOpenScan }: Pick<DialogBodyProps, "state" | "onOpenScan">) => {
  if (state.error === null) {
    return null;
  }
  const scanId = state.busyScanId;
  return (
    <p role="alert" className="mt-3 text-xs text-accent">
      {state.error}
      {scanId === null ? "." : <OpenItLink scanId={scanId} onOpenScan={onOpenScan} />}
    </p>
  );
};

export const DialogBody = ({
  onClose,
  onOpenScan,
  ...body
}: DialogBodyProps): React.JSX.Element => (
  <>
    <StepBody {...body} />
    <DialogError state={body.state} onOpenScan={onOpenScan} />
    <div className="mt-4 flex justify-end">
      <button
        type="button"
        className={ACTION_CLASS}
        // A request is in flight: closing now would drop its outcome.
        disabled={body.state.busy}
        onClick={onClose}
      >
        Cancel
      </button>
    </div>
  </>
);
