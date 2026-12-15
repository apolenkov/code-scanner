export interface ApiQueueItem {
  readonly ticketId: string;
  readonly targetDir: string;
  readonly repoName: string;
  readonly position: number;
  readonly enqueuedAt: number;
}

export interface ApiQueue {
  readonly items: readonly ApiQueueItem[];
  readonly active: {
    readonly scanId: string;
    readonly targetDir: string;
    readonly repoName: string;
  } | null;
}

import type { QueueTicket } from "@codescan/core";

export type ApiQueueTicket = QueueTicket;

export type StartScanResult =
  | { readonly id: string }
  | {
      readonly ticketId: string;
      readonly queued: true;
      readonly position: number;
    };
