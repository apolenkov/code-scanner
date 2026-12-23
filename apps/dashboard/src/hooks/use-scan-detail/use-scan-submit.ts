import { useState } from "react";

import type { CreateScanResult, DashboardApi } from "../../api/api-context/dashboard-api.js";
import { isQueuedScan } from "../../api/api-context/dashboard-api.js";
import { isApiError } from "../../api/http-api/http-api.js";
import type { CreateScanRequest, QueueTicket, StreamOption } from "../../api/types.js";
import type { FormError } from "../../model/file-adapter/form-error.js";
import {
  availableOssTools,
  scanFormError,
  scanRequestFor,
  splitSelection,
} from "../../model/scan-request/scan-request.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import { LEFT_NEW_SCAN } from "../../model/tools-summary/url-state.js";
import type { DriftState } from "../poll-delay/use-drift-ack.js";
import { useQueueTicket } from "../use-now/use-queue-ticket.js";
import { useUndoOffer } from "../use-type-ahead/use-undo-offer.js";
import type { NavMode } from "../use-type-ahead/use-url-state.js";
import { useScanPost } from "./use-scan-post.js";

/** Submit flow of the new-scan view: validation, the honest POST, and the
 * queue wait that follows a 202 ticket. A queued scan stays on the form
 * with a live position; cancel drops the ticket with an 8 s Undo that
 * re-posts the same request. */

const BUSY_RACE_CODE = "not-queued";

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface QueuedTicket {
  readonly ticketId: string;
  readonly position: number;
}

interface QueuedState extends QueuedTicket {
  readonly request: CreateScanRequest;
}

interface ScanSubmitDeps {
  readonly api: DashboardApi;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly ossTools: readonly string[];
  readonly reveal: boolean;
  readonly drift: DriftState;
  readonly driftError: Error | undefined;
  readonly options?: readonly StreamOption[];
}

const formFor = ({ url, ossTools, reveal, drift, driftError, options }: ScanSubmitDeps) => ({
  url,
  ossTools:
    options === undefined
      ? ossTools
      : ossTools.filter((tool) =>
          availableOssTools(options.find((option) => option.id === "oss")).includes(tool),
        ),
  reveal,
  driftReady: drift.ready && driftError === undefined,
  drifted: drift.drifted,
  driftAcknowledged: drift.acknowledged,
});

const urlPathField = (path: string | null): FormError["field"] =>
  path?.trim().startsWith("/") ? null : "targetDir";

type CancelOutcome =
  | { readonly name: "cancelled" }
  | { readonly name: "race" }
  | { readonly name: "error"; readonly message: string };

/** Cancel one ticket: a ticket that started between the last poll and the
 * cancel reports `not-queued` — the poll delivers its scan id shortly, so
 * the card simply stays. */
const cancelTicket = async (api: DashboardApi, ticketId: string): Promise<CancelOutcome> => {
  try {
    await api.cancelQueued(ticketId);
    return { name: "cancelled" };
  } catch (error_) {
    if (isApiError(error_) && error_.code === BUSY_RACE_CODE) {
      return { name: "race" };
    }
    return { name: "error", message: errorMessage(error_) };
  }
};

/** Next queued state after a cancel: null clears the card. */
const cancelNext = async (
  api: DashboardApi,
  queued: QueuedState,
  onAsyncError: (message: string) => void,
): Promise<QueuedState | null> => {
  const outcome = await cancelTicket(api, queued.ticketId);
  if (outcome.name === "race") {
    return queued;
  }
  if (outcome.name === "error") {
    onAsyncError(outcome.message);
    return queued;
  }
  return null;
};

const livePosition = (ticket: QueueTicket | null, fallback: number): number =>
  ticket !== null && ticket.state === "queued" ? ticket.position : fallback;

interface QueueFlowDeps {
  readonly api: DashboardApi;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly offerUndo: (request: CreateScanRequest) => void;
  readonly onFailed: (message: string) => void;
  readonly onAsyncError: (message: string) => void;
}

interface QueueSetters {
  readonly setQueued: (queued: QueuedState | null) => void;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

const adoptResult = (
  result: CreateScanResult | null,
  request: CreateScanRequest,
  { setQueued, setUrl }: QueueSetters,
): void => {
  if (result === null) {
    return;
  }
  if (isQueuedScan(result)) {
    setQueued({
      ticketId: result.ticketId,
      position: result.position,
      request,
    });
  } else {
    setQueued(null);
    setUrl({ ...LEFT_NEW_SCAN, scan: result.id }, "push");
  }
};

const startedTicket =
  ({ setQueued, setUrl }: QueueSetters) =>
  (scanId: string): void => {
    setQueued(null);
    setUrl({ ...LEFT_NEW_SCAN, scan: scanId }, "push");
  };

const polledTicket =
  (setQueued: (queued: QueuedState | null) => void, onFailed: (message: string) => void) =>
  (state: QueueTicket): void => {
    if (state.state === "failed") {
      setQueued(null);
      onFailed(state.error.message);
    } else if (state.state === "cancelled") {
      setQueued(null);
    }
  };

const queuedTicket = (
  queued: QueuedState | null,
  ticket: QueueTicket | null,
): QueuedTicket | null =>
  queued === null
    ? null
    : ({
        ticketId: queued.ticketId,
        position: livePosition(ticket, queued.position),
      } satisfies QueuedTicket);

/** Queued-ticket state: live position, terminal states, cancel. */
const useQueueFlow = ({ api, setUrl, offerUndo, onFailed, onAsyncError }: QueueFlowDeps) => {
  const [queued, setQueued] = useState<QueuedState | null>(null);
  const setters: QueueSetters = { setQueued, setUrl };
  const { ticket } = useQueueTicket({
    api,
    ticketId: queued?.ticketId ?? null,
    onStarted: startedTicket(setters),
    onTicket: polledTicket(setQueued, onFailed),
  });
  const adopt = (result: CreateScanResult | null, request: CreateScanRequest): void => {
    adoptResult(result, request, setters);
  };
  const cancel = async (): Promise<void> => {
    if (queued === null) {
      return;
    }
    const next = await cancelNext(api, queued, onAsyncError);
    if (next === null) {
      offerUndo(queued.request);
    }
    setQueued(next);
  };
  return {
    ticket: queuedTicket(queued, ticket),
    adoptResult: adopt,
    cancelQueued: cancel,
  };
};

interface SubmitArgs {
  readonly deps: ScanSubmitDeps;
  readonly post: (request: CreateScanRequest) => Promise<CreateScanResult | null>;
  readonly adopt: (result: CreateScanResult | null, request: CreateScanRequest) => void;
  readonly fail: (message: string, field: FormError["field"]) => void;
}

/** Validated honest submit: builds the request from runnable streams only,
 * posts it, adopts the answer. Blocked streams never reach the server. */
const submitForm = async ({ deps, post, adopt, fail }: SubmitArgs): Promise<void> => {
  const form = formFor(deps);
  const invalid = scanFormError(form);
  if (invalid !== null) {
    fail(invalid, urlPathField(form.url.path));
    return;
  }
  const { runnable } = splitSelection(deps.url.streams, deps.options ?? []);
  const honest = { ...form, url: { ...form.url, streams: [...runnable] } };
  const request = scanRequestFor(honest);
  adopt(await post(request), request);
};

export interface ScanSubmit {
  readonly busy: boolean;
  readonly error: FormError | null;
  readonly submit: () => Promise<void>;
  readonly clearError: () => void;
  readonly queued: QueuedTicket | null;
  readonly cancelQueued: () => Promise<void>;
  readonly undoAvailable: boolean;
  readonly undoCancel: () => void;
}

interface UndoArgs {
  readonly busy: boolean;
  readonly takeUndo: () => CreateScanRequest | null;
  readonly post: (request: CreateScanRequest) => Promise<CreateScanResult | null>;
  readonly adopt: (result: CreateScanResult | null, request: CreateScanRequest) => void;
}

const runUndo = ({ busy, takeUndo, post, adopt }: UndoArgs): void => {
  if (busy) {
    return;
  }
  const request = takeUndo();
  if (request !== null) {
    void post(request).then((result) => {
      adopt(result, request);
    });
  }
};

export const useScanSubmit = (deps: ScanSubmitDeps): ScanSubmit => {
  const { api, setUrl } = deps;
  const { busy, error, setError, post } = useScanPost(api);
  const { undoAvailable, offerUndo, takeUndo } = useUndoOffer();
  const fail = (message: string, field: FormError["field"]): void => {
    setError({ message, field });
  };
  const failForm = (message: string): void => {
    fail(message, null);
  };
  const failures = { onFailed: failForm, onAsyncError: failForm };
  const flow = useQueueFlow({ api, setUrl, offerUndo, ...failures });
  const submit = (): Promise<void> => submitForm({ deps, post, adopt: flow.adoptResult, fail });
  const undo = (): void => {
    runUndo({ busy, takeUndo, post, adopt: flow.adoptResult });
  };
  return {
    busy,
    error,
    submit,
    clearError: () => {
      setError(null);
    },
    queued: flow.ticket,
    cancelQueued: flow.cancelQueued,
    undoAvailable,
    undoCancel: undo,
  };
};
