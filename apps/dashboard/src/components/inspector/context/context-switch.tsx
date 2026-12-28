/** Finding-context switch: refused window, confirm gate, or the stateful
 * code-window button. Split from context-part.tsx to stay in lint budget. */

import type { ViewerFinding } from "@codescan/viewer";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import { isApiError } from "../../../api/http-api/http-api.js";
import type { ContextResponse } from "../../../api/types.js";
import type { ContextFailure } from "../../../hooks/catalog/use-finding-context.js";
import { pluralize } from "../../../model/format.js";
import { ContextBlock } from "./context-block.js";

const CONTEXT_RADIUS = 3;

const isRefused = (error: unknown): boolean =>
  isApiError(error) && error.code === "context-refused";

interface ConfirmGateProps {
  readonly onShow: () => void;
  readonly onCancel: () => void;
}

const useGateEscape = (onCancel: () => void) => {
  const gateRef = useRef<HTMLDivElement>(null);
  const cancelOnEscape = useEffectEvent((event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  });
  useEffect(() => {
    const gate = gateRef.current;
    gate?.addEventListener("keydown", cancelOnEscape);
    return () => gate?.removeEventListener("keydown", cancelOnEscape);
  }, []);
  return gateRef;
};

const ConfirmGate = ({ onShow, onCancel }: ConfirmGateProps) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const gateRef = useGateEscape(onCancel);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div ref={gateRef} className="mt-1 border border-rule px-2 py-1 text-xs">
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
  readonly setButton: (button: HTMLButtonElement | null) => void;
  readonly status: "idle" | "loading" | "loaded" | "error";
  readonly lineCount: number;
  readonly rangeLabel: string;
  readonly onToggle: () => void;
  readonly children: React.ReactNode;
}

const buttonLabel = (status: ContextButtonProps["status"]): string => {
  if (status === "loading") {
    return "Reading…";
  }
  if (status === "idle") {
    return "Show in context";
  }
  return "Hide context";
};

const ContextLoadedNote = ({ lineCount }: { readonly lineCount: number }) => (
  <p role="status" className="mt-0.5 text-xs text-ink-2">
    Context loaded, {pluralize(lineCount, "line")}
  </p>
);

const ContextNote = ({
  status,
  lineCount,
  rangeLabel,
}: Pick<ContextButtonProps, "status" | "lineCount" | "rangeLabel">) => {
  if (status === "idle") return <p className="mt-0.5 text-xs text-ink-2">{rangeLabel}</p>;
  return status === "loaded" ? <ContextLoadedNote lineCount={lineCount} /> : null;
};

const ContextContent = ({
  status,
  controlId,
  children,
}: Pick<ContextButtonProps, "status" | "controlId" | "children">) =>
  status === "idle" ? null : (
    <div id={controlId} className="mt-1">
      {children}
    </div>
  );

const ContextButton = ({
  controlId,
  setButton,
  status,
  lineCount,
  rangeLabel,
  onToggle,
  children,
}: ContextButtonProps) => (
  <div>
    <button
      type="button"
      ref={setButton}
      data-context-button
      aria-expanded={status !== "idle"}
      aria-controls={controlId}
      aria-keyshortcuts="c"
      {...(status === "loading" ? { "aria-busy": true } : {})}
      onClick={onToggle}
      className="min-h-8 rounded-[2px] border border-control px-2 py-0.5 text-xs text-ink hover:bg-surface"
    >
      {buttonLabel(status)}
    </button>
    <ContextNote status={status} lineCount={lineCount} rangeLabel={rangeLabel} />
    <ContextContent status={status} controlId={controlId}>
      {children}
    </ContextContent>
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

const contextButtonPropsOf = (
  props: ContextSwitchProps,
  block: React.JSX.Element,
): Omit<ContextButtonProps, "setButton"> => ({
  controlId: `ctx-${props.finding.id}`,
  status: props.status,
  lineCount: props.lineCount,
  rangeLabel: `Reads lines ${String(Math.max(1, props.line - CONTEXT_RADIUS))}–${String(props.line + CONTEXT_RADIUS)} from your repository. Nothing is saved.`,
  onToggle: props.onToggle,
  children: block,
});

// A focused control can disappear on refusal. Capture its own card before React
// detaches the ref, but never reclaim focus from a control the operator moved to.
const useContextButtonRef = (refused: boolean) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLElement | null>(null);
  const setButton = useCallback((button: HTMLButtonElement | null): void => {
    const previous = buttonRef.current;
    fallback.current =
      button === null && previous !== null && document.activeElement === previous
        ? (previous
            .closest("[data-finding-card]")
            ?.querySelector<HTMLElement>("[data-finding-summary]") ?? null)
        : null;
    buttonRef.current = button;
  }, []);
  useLayoutEffect(() => {
    if (refused && document.activeElement === document.body) fallback.current?.focus();
    if (refused) fallback.current = null;
  }, [refused]);
  return { buttonRef, setButton };
};

const useRestoreContextButton = (
  { gateOpen, onCancelGate, onConfirm }: ContextSwitchProps,
  refused: boolean,
) => {
  const { buttonRef, setButton } = useContextButtonRef(refused);
  const restore = useRef(false);
  useEffect(() => {
    if (!gateOpen && restore.current) {
      restore.current = false;
      buttonRef.current?.focus();
    }
  }, [buttonRef, gateOpen]);
  const withRestore = (action: () => void) => (): void => {
    restore.current = true;
    action();
  };
  return { setButton, cancel: withRestore(onCancelGate), confirm: withRestore(onConfirm) };
};

export const ContextSwitch = (props: ContextSwitchProps): React.JSX.Element => {
  const { finding, path, headSha, line } = props;
  const refused = isRefused(props.error);
  const { setButton, cancel, confirm } = useRestoreContextButton(props, refused);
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
    return <ConfirmGate onShow={confirm} onCancel={cancel} />;
  }
  return <ContextButton {...contextButtonPropsOf(props, block)} setButton={setButton} />;
};
