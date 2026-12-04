import type { QueuedScanRecord, QueueFailureCode } from "@codescan/history";

import { UiApiError } from "./ui-api.js";

export const queueFailureMessage = (code: QueueFailureCode): string =>
  code === "deadline-past"
    ? "the requested deadline has passed"
    : code === "queue-request-invalid"
      ? "the saved scan request is invalid"
      : "scan preparation failed";

export const queueTerminalError = (ticket: QueuedScanRecord): UiApiError => {
  const code =
    ticket.state === "cancelled"
      ? "not-queued"
      : (ticket.errorCode ?? "preflight-failed");
  return new UiApiError(
    code,
    code === "not-queued"
      ? "the queued scan was cancelled"
      : queueFailureMessage(code),
  );
};
