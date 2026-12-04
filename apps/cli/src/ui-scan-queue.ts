import { randomUUID } from "node:crypto";
import { basename } from "node:path";

import type { HistoryStore, QueuedScanRecord } from "@codescan/history";
import { ScanQueueError } from "@codescan/history";

import { UiApiError } from "./ui-api.js";
import type {
  ApiQueue,
  ApiQueueTicket,
  StartScanRequest,
  StartScanResult,
  UiScanQueue,
} from "./ui-dto.js";
import { queueFailureMessage, queueTerminalError } from "./ui-queue-failure.js";
import { recoverQueueTargets } from "./ui-queue-recovery.js";

const BUSY = "scan-already-running";
const UNAVAILABLE = "run-manager-unavailable";
const NOT_QUEUED = "not-queued";
const PREFLIGHT_FAILED = "preflight-failed";
const DEADLINE_PAST = "deadline-past";
const QUEUE_FULL = "queue-full";
export interface QueueStartHooks {
  readonly ticketId: string;
  readonly beforeAcquire: () => void;
  readonly acquired: (abort: () => void) => void;
}
interface QueueDeps {
  readonly store: HistoryStore;
  readonly now: () => number;
  readonly staleMs: number;
  readonly pollIntervalMs: number;
  readonly start: (
    request: StartScanRequest,
    hooks?: QueueStartHooks,
  ) => Promise<{ readonly id: string }>;
}
/** SQLite is the shared ticket registry; run_lock is the sole claim lease. */
export class UiPersistentScanQueue implements UiScanQueue {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private launching = false;
  private closed = false;
  private abort: (() => void) | undefined;

  constructor(private readonly deps: QueueDeps) {
    this.refresh();
    this.schedule();
  }

  async submit(request: StartScanRequest): Promise<StartScanResult> {
    if (this.closed)
      throw new UiApiError(UNAVAILABLE, "the run manager is shutting down");
    if (request.resumeFrom !== undefined) return this.deps.start(request);
    const waiting = this.refresh();
    const deferred = waiting.length > 0 || this.launching || this.busy();
    const ticket = this.reserve(request);
    if (deferred) return this.queued(ticket.ticketId);
    this.launching = true;
    try {
      const { id } = await this.deps.start(
        request,
        this.hooks(ticket.ticketId),
      );
      return { id };
    } catch (error) {
      return this.startFailure(ticket.ticketId, error);
    } finally {
      this.abort = undefined;
      this.launching = false;
    }
  }

  snapshot(): ApiQueue {
    const run = this.deps.store.currentRun(this.deps.staleMs);
    const scan =
      run === undefined ? undefined : this.deps.store.getScan(run.scanId);
    return {
      items: this.refresh().flatMap((ticket, index) =>
        ticket.request === undefined
          ? []
          : [
              {
                ticketId: ticket.ticketId,
                targetDir: ticket.request.targetDir,
                repoName: basename(ticket.request.targetDir),
                position: index + 1,
                enqueuedAt: ticket.enqueuedAt,
              },
            ],
      ),
      active:
        scan === undefined
          ? null
          : {
              scanId: scan.id,
              targetDir: scan.targetDir,
              repoName: basename(scan.targetDir),
            },
    };
  }

  ticket(ticketId: string): ApiQueueTicket {
    this.deps.store.scanQueue.recover(ticketId, this.deps.staleMs);
    const ticket = this.requireTicket(ticketId);
    if (ticket.state === "queued")
      return { state: "queued", position: this.position(ticketId) };
    if (ticket.state === "started" && ticket.scanId !== undefined)
      return { state: "started", scanId: ticket.scanId };
    if (ticket.state === "failed") {
      const code = ticket.errorCode ?? PREFLIGHT_FAILED;
      return {
        state: "failed",
        error: { code, message: queueFailureMessage(code) },
      };
    }
    return { state: "cancelled" };
  }

  cancel(ticketId: string): void {
    this.requireTicket(ticketId);
    if (!this.deps.store.scanQueue.cancel(ticketId, this.deps.staleMs))
      throw new UiApiError(NOT_QUEUED, "only a queued scan can be cancelled");
  }

  shutdown(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.abort?.();
  }

  private refresh(): readonly QueuedScanRecord[] {
    for (const ticket of this.deps.store.scanQueue.pending())
      this.deps.store.scanQueue.recover(ticket.ticketId, this.deps.staleMs);
    return this.deps.store.scanQueue.pending();
  }
  private isClosed(): boolean {
    return this.closed;
  }

  private busy(): boolean {
    return this.deps.store.currentRun(this.deps.staleMs) !== undefined;
  }
  private requireTicket(id: string): QueuedScanRecord {
    const ticket = this.deps.store.scanQueue.get(id);
    if (ticket === undefined)
      throw new UiApiError("not-found", "queue ticket not found");
    return ticket;
  }
  private position(id: string): number {
    return (
      this.deps.store.scanQueue
        .pending()
        .findIndex((ticket) => ticket.ticketId === id) + 1
    );
  }
  private queued(id: string): StartScanResult {
    return { ticketId: id, queued: true, position: this.position(id) };
  }
  private reserve(request: StartScanRequest): QueuedScanRecord {
    try {
      return this.deps.store.scanQueue.enqueue({
        ticketId: randomUUID(),
        enqueuedAt: this.deps.now(),
        request,
      });
    } catch (error) {
      if (error instanceof ScanQueueError)
        throw new UiApiError(
          error.code === QUEUE_FULL ? QUEUE_FULL : "invalid-request",
          error.code === QUEUE_FULL
            ? "the scan queue is full (20 pending scans)"
            : "scan request cannot be saved safely",
        );
      throw error;
    }
  }
  private hooks(ticketId: string): QueueStartHooks {
    return {
      ticketId,
      beforeAcquire: () => {
        if (this.closed || this.requireTicket(ticketId).state !== "queued")
          throw new UiApiError(NOT_QUEUED, "the queued scan was cancelled");
      },
      acquired: (abort) => {
        this.abort = abort;
      },
    };
  }
  private fail(id: string, error: unknown): void {
    if (this.closed || (error instanceof UiApiError && error.code === BUSY))
      return;
    this.deps.store.scanQueue.recover(
      id,
      this.deps.staleMs,
      error instanceof UiApiError && error.code === DEADLINE_PAST
        ? DEADLINE_PAST
        : PREFLIGHT_FAILED,
    );
  }
  private startFailure(id: string, error: unknown): StartScanResult {
    const completed = this.requireTicket(id);
    if (completed.state === "started" && completed.scanId !== undefined)
      return { id: completed.scanId };
    // The submitting client can receive the sanitized preflight diagnostics
    // from its own attempt. Persisted tickets retain only their fixed code.
    if (
      completed.state === "failed" &&
      error instanceof UiApiError &&
      error.code === PREFLIGHT_FAILED &&
      completed.errorCode === error.code
    )
      throw error;
    if (completed.state === "cancelled" || completed.state === "failed")
      throw queueTerminalError(completed);
    if (
      error instanceof UiApiError &&
      error.code === BUSY &&
      completed.state === "queued"
    )
      return this.queued(id);
    this.fail(id, error);
    throw error;
  }
  private schedule(): void {
    if (this.closed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.pump();
    }, this.deps.pollIntervalMs);
    this.timer.unref();
  }
  private async pump(): Promise<void> {
    if (this.closed) return;
    try {
      await recoverQueueTargets(
        this.deps.store,
        this.deps.staleMs,
        () => this.closed,
      );
      const ticket = this.refresh()[0];
      if (
        this.isClosed() ||
        this.launching ||
        this.busy() ||
        ticket?.request === undefined
      )
        return;
      this.launching = true;
      try {
        await this.deps.start(ticket.request, this.hooks(ticket.ticketId));
      } catch (error) {
        this.fail(ticket.ticketId, error);
      } finally {
        this.launching = false;
        this.abort = undefined;
      }
    } catch {
      // A transient database failure must not strand the persisted queue.
    } finally {
      this.schedule();
    }
  }
}
