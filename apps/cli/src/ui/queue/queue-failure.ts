import type { QueuedScanRecord, QueueFailureCode } from "@codescan/history";

import { UiApiError } from "../add-stream/api.js";

export const queueFailureMessage = (code: QueueFailureCode): string => {
  if (code === "deadline-past") return "the requested deadline has passed";
  if (code === "queue-request-invalid") return "the saved scan request is invalid";
  return "scan preparation failed";
};

export const queueTerminalError = (ticket: QueuedScanRecord): UiApiError => {
  const code =
    ticket.state === "cancelled" ? "not-queued" : (ticket.errorCode ?? "preflight-failed");
  return new UiApiError(
    code,
    code === "not-queued" ? "the queued scan was cancelled" : queueFailureMessage(code),
  );
};
