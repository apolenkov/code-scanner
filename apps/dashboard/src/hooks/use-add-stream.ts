import type { RefObject } from "react";
import { useCallback, useEffect, useReducer, useRef } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import { ApiError } from "../api/http-api.js";
import type {
  AddStreamRequest,
  ApiScanDetail,
  DriftInfo,
  StreamOption,
} from "../api/types.js";
import { hasDrift } from "../model/scan-request.js";

/** Add-stream flow (brief §2/§6.1): pick a missing stream → see the
 * worktree drift (HEAD then vs now, changed files) → an explicit second
 * action confirms. `acknowledgeDrift: true` is posted only when that step
 * rendered real drift — never on a clean preview, so a worktree that changed
 * behind the dialog still hits the server's 409 and re-asks. */

export interface ConfirmStep {
  readonly option: StreamOption;
  readonly drift: DriftInfo | null;
}

type Step =
  | { readonly name: "pick" }
  | { readonly name: "confirm"; readonly pending: ConfirmStep }
  | { readonly name: "starting"; readonly option: StreamOption };

export interface DialogState {
  readonly step: Step;
  readonly busy: boolean;
  readonly error: string | null;
  /** Active scan behind a busy-slot refusal, for the "open it" link. */
  readonly busyScanId: string | null;
}

type DialogAction =
  | { readonly type: "busy" }
  | { readonly type: "confirm"; readonly pending: ConfirmStep }
  | { readonly type: "starting"; readonly option: StreamOption }
  | {
      readonly type: "error";
      readonly message: string;
      readonly busyScanId?: string | null;
    }
  | { readonly type: "reset" };

const INITIAL: DialogState = {
  step: { name: "pick" },
  busy: false,
  error: null,
  busyScanId: null,
};

const reduce = (state: DialogState, action: DialogAction): DialogState => {
  switch (action.type) {
    case "busy":
      return { ...state, busy: true, error: null, busyScanId: null };
    case "confirm":
      return {
        step: { name: "confirm", pending: action.pending },
        busy: false,
        error: null,
        busyScanId: null,
      };
    case "starting":
      return {
        step: { name: "starting", option: action.option },
        busy: true,
        error: null,
        busyScanId: null,
      };
    case "error":
      // Back to the picker: keeping the step at "starting" leaves the
      // "starting …" line on screen after the launch failed.
      return {
        step: { name: "pick" },
        busy: false,
        error: action.message,
        busyScanId: action.busyScanId ?? null,
      };
    case "reset":
      return INITIAL;
  }
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The POST body mirrors what the operator actually saw: `acknowledgeDrift`
 * only when the confirm step rendered real drift — a clean or unavailable
 * preview never preempts the server's 409. */
const addStreamRequest = (pending: ConfirmStep): AddStreamRequest => {
  const { option } = pending;
  return {
    detectorId: option.id.startsWith("oss:") ? "oss" : option.id,
    ...(option.tools === undefined ? {} : { ossTools: option.tools }),
    ...(pending.drift !== null && hasDrift(pending.drift)
      ? { acknowledgeDrift: true as const }
      : {}),
  };
};

const useConfirmFocus = (
  stepName: Step["name"],
  confirmRef: RefObject<HTMLButtonElement | null>,
): void => {
  useEffect(() => {
    if (stepName === "confirm") {
      confirmRef.current?.focus();
    }
  }, [stepName, confirmRef]);
};

// A `?scan=<id>&add=<stream>` deep link lands straight on the drift
// confirmation for that stream — once, even if options load asynchronously.
const useAutoPick = (
  options: readonly StreamOption[],
  initialStream: string | undefined,
  pick: (option: StreamOption) => Promise<void>,
): void => {
  const autoPickedRef = useRef(false);
  useEffect(() => {
    if (autoPickedRef.current) {
      return;
    }
    const option = options.find((entry) => entry.id === initialStream);
    if (option !== undefined && option.preflight?.ok !== false) {
      autoPickedRef.current = true;
      void pick(option);
    }
  }, [options, initialStream, pick]);
};

interface ConfirmDeps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly dispatch: (action: DialogAction) => void;
  readonly onStarted: (jobId: number) => void;
  readonly onClose: () => void;
}

const BUSY_SLOT_CODE = "scan-already-running";

/** Active scan behind a busy-slot refusal, for the "open it" link. */
const activeScanId = async (api: DashboardApi): Promise<string | null> => {
  try {
    return (await api.queue()).active?.scanId ?? null;
  } catch {
    return null;
  }
};

const busySlotError = async (
  api: DashboardApi,
  dispatch: (action: DialogAction) => void,
): Promise<void> => {
  // The "or open it" tail is rendered with the link by the dialog: a
  // refusal without a known active scan ends after "finish".
  dispatch({
    type: "error",
    message: "Another scan is running. Wait for it to finish",
    busyScanId: await activeScanId(api),
  });
};

const confirmStream = async (
  { api, scanId, dispatch, onStarted, onClose }: ConfirmDeps,
  pending: ConfirmStep,
): Promise<void> => {
  const { option } = pending;
  dispatch({ type: "starting", option });
  try {
    const job = await api.addStream(scanId, addStreamRequest(pending));
    onStarted(job.jobId);
    onClose();
  } catch (error) {
    if (error instanceof ApiError && error.code === "head-drift") {
      // The worktree moved between the preview and the POST: re-read the
      // drift and ask again rather than trusting the error details.
      try {
        const drift = await api.drift(scanId);
        dispatch({ type: "confirm", pending: { option, drift } });
        return;
      } catch {
        // fall through to the generic error path
      }
    }
    if (error instanceof ApiError && error.code === BUSY_SLOT_CODE) {
      await busySlotError(api, dispatch);
      return;
    }
    dispatch({ type: "error", message: errorMessage(error) });
  }
};

export interface AddStreamDeps {
  readonly scan: ApiScanDetail;
  readonly options: readonly StreamOption[];
  readonly api: DashboardApi;
  readonly initialStream?: string;
  readonly onClose: () => void;
  readonly onStarted: (jobId: number) => void;
}

export interface AddStreamView {
  readonly state: DialogState;
  readonly confirmRef: RefObject<HTMLButtonElement | null>;
  readonly pick: (option: StreamOption) => Promise<void>;
  readonly confirm: (pending: ConfirmStep) => Promise<void>;
  readonly reset: () => void;
}

export const useAddStream = ({
  scan,
  options,
  api,
  initialStream,
  onClose,
  onStarted,
}: AddStreamDeps): AddStreamView => {
  const [state, dispatch] = useReducer(reduce, INITIAL);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useConfirmFocus(state.step.name, confirmRef);

  const pick = useCallback(
    async (option: StreamOption): Promise<void> => {
      dispatch({ type: "busy" });
      try {
        const drift = await api.drift(scan.id);
        dispatch({ type: "confirm", pending: { option, drift } });
      } catch (error) {
        dispatch({ type: "error", message: errorMessage(error) });
      }
    },
    [api, scan.id],
  );

  useAutoPick(options, initialStream, pick);

  const confirm = (pending: ConfirmStep): Promise<void> =>
    confirmStream(
      { api, scanId: scan.id, dispatch, onStarted, onClose },
      pending,
    );
  const reset = (): void => dispatch({ type: "reset" });
  return { state, confirmRef, pick, confirm, reset };
};
