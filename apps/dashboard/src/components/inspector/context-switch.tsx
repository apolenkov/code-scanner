/** Finding-context switch: refused window, confirm gate, or the stateful
 * code-window button. Split from context-part.tsx to stay in lint budget. */

import type { ViewerFinding } from "@codescan/viewer";
import { useEffect, useRef } from "react";

import { ApiError } from "../../api/http-api.js";
import type { ContextResponse } from "../../api/types.js";
import type { ContextFailure } from "../../hooks/use-finding-context.js";
import { ContextBlock } from "./context-block.js";

const CONTEXT_RADIUS = 3;

const isRefused = (error: unknown): boolean =>
  error instanceof ApiError && error.code === "context-refused";

const ConfirmGate = ({
  onShow,
  onCancel,
}: {
  readonly onShow: () => void;
  readonly onCancel: () => void;
}) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div className="mt-1 border border-rule px-2 py-1 text-xs">
      <p className="text-ink">This line may contain a live secret.</p>
      <p className="text-ink-2">Show it on screen?</p>
      <div className="mt-1 flex gap-2">
        <button
          type="button"
          onClick={onShow}
          className="min-h-8 rounded-[2px] border border-control px-2 py-0.5 text-xs text-ink hover:bg-surface"
        >
          Show line
        </button>
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          className="min-h-8 rounded-[2px] border border-control px-2 py-0.5 text-xs text-ink hover:bg-surface"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

interface ContextButtonProps {
  readonly controlId: string;
  readonly status: "idle" | "loading" | "loaded" | "error";
  readonly lineCount: number;
  readonly rangeLabel: string;
  readonly onToggle: () => void;
  readonly children: React.ReactNode;
}

const ContextButton = ({
  controlId,
  status,
  lineCount,
  rangeLabel,
  onToggle,
  children,
}: ContextButtonProps) => (
  <div>
    <button
      type="button"
      data-context-button
      aria-expanded={status !== "idle"}
      aria-controls={controlId}
      aria-keyshortcuts="c"
      {...(status === "loading" ? { "aria-busy": true } : {})}
      onClick={onToggle}
      className="min-h-8 rounded-[2px] border border-control px-2 py-0.5 text-xs text-ink hover:bg-surface"
    >
      {status === "loading"
        ? "Reading…"
        : status === "idle"
          ? "Show in context"
          : "Hide context"}
    </button>
    {status === "idle" && (
      <p className="mt-0.5 text-xs text-ink-2">{rangeLabel}</p>
    )}
    {status === "loaded" && (
      <p role="status" className="mt-0.5 text-xs text-ink-2">
        Context loaded, {lineCount} lines
      </p>
    )}
    {status !== "idle" && (
      <div id={controlId} className="mt-1">
        {children}
      </div>
    )}
  </div>
);

interface ContextSwitchProps {
  readonly finding: ViewerFinding;
  readonly path: string;
  readonly headSha: string;
  readonly line: number;
  readonly status: "idle" | "loading" | "loaded" | "error";
  readonly lineCount: number;
  readonly data: ContextResponse | undefined;
  readonly error: ContextFailure;
  readonly confirmed: boolean;
  readonly gateOpen: boolean;
  readonly onConfirm: () => void;
  readonly onCancelGate: () => void;
  readonly onToggle: () => void;
  readonly onRetry: () => void;
}

export const ContextSwitch = (props: ContextSwitchProps) => {
  const { finding, path, headSha, line } = props;
  const refused = isRefused(props.error);
  const opened = props.status === "idle" ? "loading" : props.status;
  const block = (
    <ContextBlock
      path={path}
      excerpt={finding.excerpt}
      response={props.data}
      status={refused ? "error" : opened}
      error={props.error}
      where={{ path, line, headSha }}
      onRetry={props.onRetry}
    />
  );
  if (refused) {
    return block;
  }
  if (props.gateOpen && !props.confirmed) {
    return (
      <ConfirmGate onShow={props.onConfirm} onCancel={props.onCancelGate} />
    );
  }
  return (
    <ContextButton
      controlId={`ctx-${finding.id}`}
      status={props.status}
      lineCount={props.lineCount}
      rangeLabel={`Reads lines ${Math.max(1, line - CONTEXT_RADIUS)}–${line + CONTEXT_RADIUS} from your repository. Nothing is saved.`}
      onToggle={props.onToggle}
    >
      {block}
    </ContextButton>
  );
};
