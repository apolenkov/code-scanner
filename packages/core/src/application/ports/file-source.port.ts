// File-content read port: application declares it, infrastructure
// (file-source.adapter) implements it. Result union — data, not exceptions.

import type { FileItem, SkipReason } from "../../domain/verdict/file-item.js";
import type { DiscoveredEntry } from "./discovery.port.js";

export const FILE_SOURCE_ERROR_CODES = [
  "file-path-encoding",
  "file-stat-failed",
  "file-read-failed",
] as const;

export type FileSourceErrorCode = (typeof FILE_SOURCE_ERROR_CODES)[number];

/** Source I/O failure — the orchestrator maps it to verdict `error`, not skip. */
export interface FileSourceError {
  readonly code: FileSourceErrorCode;
  /** Safe diagnostic text; adapter exception messages and paths are never copied. */
  readonly message: string;
  /** Node syscall code (e.g. "ENOENT", "EACCES") when the error carries one. */
  readonly syscall?: string;
}

export type FileItemResult =
  | { readonly ok: true; readonly item: FileItem }
  | { readonly ok: false; readonly reason: SkipReason }
  | { readonly ok: false; readonly error: FileSourceError };

export interface ReadFileItemOptions {
  readonly maxFileBytes: number;
  /** Trusted scan root — mandatory: every tracked read must pass through
   * the rooted, no-follow containment path (no unrooted reads). */
  readonly rootDir: string;
}

/** Port for reading a tracked file into a FileItem with filters (mode/size/encoding). */
export interface FileSource {
  read(entry: DiscoveredEntry, opts: ReadFileItemOptions): Promise<FileItemResult>;
}
