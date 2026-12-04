/** Folder-browser and scan-queue wire types: `GET /api/fs`, `GET /api/queue`
 * and the 202 queued answer of `POST /api/scans`. Split from `types.ts`
 * to keep the shared contract file under the file-size budget. */

/** One `GET /api/fs` entry: a subdirectory with its git marker. The
 * listing carries names, paths and the marker only — never file contents,
 * sizes, times or modes. */
export interface FsEntry {
  readonly name: string;
  readonly path: string;
  readonly isGit: boolean;
}

/** `GET /api/fs` listing. `parent` is null at the home root; `truncated`
 * is present only when the server cut the entries at its 2000 cap. */
export interface FsListing {
  readonly path: string;
  readonly parent: string | null;
  readonly entries: readonly FsEntry[];
  readonly truncated?: boolean;
}

/** One waiting ticket of `GET /api/queue`. */
export interface QueueItem {
  readonly ticketId: string;
  readonly targetDir: string;
  readonly repoName: string;
  readonly position: number;
  readonly enqueuedAt: number;
}

/** The running scan behind the queue snapshot, if any. */
export interface QueueActive {
  readonly scanId: string;
  readonly targetDir: string;
  readonly repoName: string;
}

/** `GET /api/queue` snapshot: waiting tickets plus the active scan. */
export interface QueueSnapshot {
  readonly items: readonly QueueItem[];
  readonly active: QueueActive | null;
}

/** `GET /api/queue/:ticketId` ticket state. */
export type QueueTicket =
  | { readonly state: "queued"; readonly position: number }
  | { readonly state: "started"; readonly scanId: string }
  | { readonly state: "cancelled" }
  | {
      readonly state: "failed";
      readonly error: { readonly code: string; readonly message: string };
    };

/** `POST /api/scans` answer when the run slot is busy: the scan waits
 * for its turn instead of starting now. */
export interface QueuedScan {
  readonly ticketId: string;
  readonly queued: true;
  readonly position: number;
}
