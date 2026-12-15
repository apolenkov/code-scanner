import type { QueuedScanRequest } from "./queued-scan-request.js";

export type QueueFailureCode = "deadline-past" | "queue-request-invalid" | "preflight-failed";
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
    ...args: [ticketId: string, scanId: string, owner: string, staleMs: number]
  ) => string | undefined;
  readonly recover: (ticketId: string, staleMs: number, failure?: QueueFailureCode) => boolean;
  readonly fail: (
    ...args: [ticketId: string, code: QueueFailureCode, staleMs: number, owner?: string]
  ) => boolean;
}
export interface ScanQueueError extends Error {
  readonly name: "ScanQueueError";
  readonly code: "queue-full" | "queue-request-invalid";
}

const queueErrorPrototype = Object.create(Error.prototype, {
  name: { value: "ScanQueueError" },
}) as ScanQueueError;

const queueErrorCtor = function (code: ScanQueueError["code"]): ScanQueueError {
  const error = Reflect.construct(Error, [code], queueErrorCtor) as ScanQueueError;
  Reflect.set(error, "code", code);
  return error;
};

Reflect.set(queueErrorCtor, "prototype", queueErrorPrototype);
Reflect.defineProperty(queueErrorCtor, "name", { value: "ScanQueueError" });
Reflect.defineProperty(queueErrorPrototype, "constructor", {
  value: queueErrorCtor,
  writable: true,
  configurable: true,
});

export const ScanQueueError = queueErrorCtor as unknown as {
  new (code: ScanQueueError["code"]): ScanQueueError;
  readonly prototype: ScanQueueError;
};
