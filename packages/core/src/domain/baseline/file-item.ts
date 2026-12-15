/** Reasons a file is skipped — discovery/decoding cuts, a detector that
 * declined to scan it, or a finished Pi selection decision
 * (spec scan-orchestration-pi, finding-model). */
export const SKIP_REASONS = [
  "binary",
  "detector-skip",
  "encoding",
  "missing",
  "pi-not-selected",
  "size",
  "symlink",
  "submodule",
  "untracked",
] as const;

export type SkipReason = (typeof SKIP_REASONS)[number];

/** Persistable fingerprint of a file — everything needed to re-read the
 * content, without the content itself. Dedupe groups carry a FileRef as
 * their canonical so persistence events can embed it: the decoded text
 * MUST NOT appear in JSON-serializable run events (spec
 * scan-orchestration: no plaintext in history/cache). */
export interface FileRef {
  /** Repo-relative POSIX path. */
  readonly path: string;
  readonly absPath: string;
  /** Git mode of the canonical entry — the pipeline re-reads via it. */
  readonly mode: number;
  /** sha256 of the content (hex, 64 chars) — "" for path-only groups. */
  readonly sha256: string;
  readonly sizeBytes: number;
}

/** A tracked file ready for scanning: text already decoded to UTF-8;
 * sha256 duplicates are attributed to the first path of the group. */
export interface FileItem {
  /** Repo-relative POSIX path. */
  readonly path: string;
  readonly absPath: string;
  /** sha256 of the content (hex, 64 chars) — the dedupe and cache key. */
  readonly sha256: string;
  readonly sizeBytes: number;
  /** Decoded UTF-8 (strict; the cp1251 fallback happens in the adapter). */
  readonly text: string;
  /** First path of the sha256 group when the file is a duplicate. */
  readonly duplicateOf?: string;
}
