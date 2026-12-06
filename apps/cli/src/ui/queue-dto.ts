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

export type ApiQueueTicket =
  | { readonly state: "queued"; readonly position: number }
  | { readonly state: "started"; readonly scanId: string }
  | { readonly state: "cancelled" }
  | {
      readonly state: "failed";
      readonly error: { readonly code: string; readonly message: string };
    };

export type StartScanResult =
  | { readonly id: string }
  | {
      readonly ticketId: string;
      readonly queued: true;
      readonly position: number;
    };
