import type { Dispatch, RefObject } from "react";
import { useCallback, useEffect, useReducer, useRef } from "react";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import { isApiError } from "../../../api/http-api/http-api.js";
import type {
  AddStreamRequest,
  ApiScanDetail,
  DriftInfo,
  StreamOption,
} from "../../../api/types.js";
import { hasDrift } from "../../../model/scan/scan-request.js";

/** Add-stream flow with drift confirmation: pick a missing stream → see the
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
      return { ...INITIAL, step: { name: "confirm", pending: action.pending } };
    case "starting":
      return { ...INITIAL, step: { name: "starting", option: action.option }, busy: true };
    case "error":
      // Back to the picker: keeping the step at "starting" leaves the
      // "starting …" line on screen after the launch failed.
      return { ...INITIAL, error: action.message, busyScanId: action.busyScanId ?? null };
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
  const [autoPicked, markAutoPicked] = useReducer(
    (state: boolean, picked: boolean) => picked || state,
    false,
  );
  useEffect(() => {
    if (autoPicked) {
      return;
    }
    const option = options.find((entry) => entry.id === initialStream);
    if (option !== undefined && option.preflight?.ok !== false) {
      markAutoPicked(true);
      void pick(option);
    }
  }, [autoPicked, options, initialStream, pick]);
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

const retryConfirm = async (
  api: DashboardApi,
  scanId: string,
  option: StreamOption,
): Promise<ConfirmStep | null> => {
  try {
    return { option, drift: await api.drift(scanId) };
  } catch {
    return null;
  }
};

const retryOnDrift = async (
  deps: ConfirmDeps,
  option: StreamOption,
  error: unknown,
): Promise<boolean> => {
  if (!(isApiError(error) && error.code === "head-drift")) {
    return false;
  }
  // The worktree moved between the preview and the POST: re-read the
  // drift and ask again rather than trusting the error details.
  const pending = await retryConfirm(deps.api, deps.scanId, option);
  if (pending === null) {
    return false;
  }
  deps.dispatch({ type: "confirm", pending });
  return true;
};

const handleConfirmError = async (
  deps: ConfirmDeps,
  option: StreamOption,
  error: unknown,
): Promise<void> => {
  if (await retryOnDrift(deps, option, error)) {
    return;
  }
  if (isApiError(error) && error.code === BUSY_SLOT_CODE) {
    await busySlotError(deps.api, deps.dispatch);
    return;
  }
  deps.dispatch({ type: "error", message: errorMessage(error) });
};

const confirmStream = async (deps: ConfirmDeps, pending: ConfirmStep): Promise<void> => {
  const { option } = pending;
  deps.dispatch({ type: "starting", option });
  try {
    const job = await deps.api.addStream(deps.scanId, addStreamRequest(pending));
    deps.onStarted(job.jobId);
    deps.onClose();
  } catch (error) {
    await handleConfirmError(deps, option, error);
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

/** Reads the drift of the scan for the chosen stream and moves the dialog to its confirm step. */
const usePick = (
  api: DashboardApi,
  scanId: ApiScanDetail["id"],
  dispatch: Dispatch<DialogAction>,
): AddStreamView["pick"] =>
  useCallback(
    async (option: StreamOption): Promise<void> => {
      dispatch({ type: "busy" });
      try {
        const drift = await api.drift(scanId);
        dispatch({ type: "confirm", pending: { option, drift } });
      } catch (error) {
        dispatch({ type: "error", message: errorMessage(error) });
      }
    },
    [api, scanId, dispatch],
  );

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
  const pick = usePick(api, scan.id, dispatch);

  useAutoPick(options, initialStream, pick);

  const confirm = (pending: ConfirmStep): Promise<void> =>
    confirmStream({ api, scanId: scan.id, dispatch, onStarted, onClose }, pending);
  const reset = (): void => {
    dispatch({ type: "reset" });
  };
  return { state, confirmRef, pick, confirm, reset };
};
