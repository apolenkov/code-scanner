import type { QueuedScanRequest } from "./queued-scan-request.js";

export type QueueFailureCode =
  "deadline-past" | "queue-request-invalid" | "preflight-failed";
export interface QueuedScanRecord {
  readonly ticketId: string;
  readonly enqueuedAt: number;
  readonly state: "queued" | "started" | "cancelled" | "failed";
  readonly request: QueuedScanRequest | undefined;
  readonly scanId: string | undefined;
  readonly errorCode: QueueFailureCode | undefined;
}
export interface ScanQueueStore {
  readonly enqueue: (input: {
    readonly ticketId: string;
    readonly enqueuedAt: number;
    readonly request: unknown;
  }) => QueuedScanRecord;
  readonly pending: () => readonly QueuedScanRecord[];
  readonly get: (ticketId: string) => QueuedScanRecord | undefined;
  readonly cancel: (ticketId: string, staleMs: number) => boolean;
  readonly acquire: (
    ticketId: string,
    scanId: string,
    owner: string,
    staleMs: number,
  ) => string | undefined;
  readonly recover: (
    ticketId: string,
    staleMs: number,
    failure?: QueueFailureCode,
  ) => boolean;
  readonly fail: (
    ticketId: string,
    code: QueueFailureCode,
    staleMs: number,
    owner?: string,
  ) => boolean;
}
export class ScanQueueError extends Error {
  constructor(readonly code: "queue-full" | "queue-request-invalid") {
    super(code);
    this.name = "ScanQueueError";
  }
}
