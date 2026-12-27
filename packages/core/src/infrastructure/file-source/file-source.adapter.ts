// Every read is rooted: lexical + canonical containment, a per-component
// lstat walk, O_NOFOLLOW open pinned to the walked inode, and size checks on
// the handle and its buffer before decode/hash. Hash decoded text so
// equivalent encodings dedupe. The stat+read+size machinery itself lives
// in file-source.io.ts — this adapter owns item shaping (git-mode
// screening, decode, sha256).

import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";

import { BYTE_PATH_PREFIX, type DiscoveredEntry } from "../../application/ports/discovery.port.js";
import type { FileItemResult } from "../../application/ports/file-source.port.js";
import type { ReadFileItemOptions } from "../../application/ports/file-source.port.js";
import { decodeFile } from "./encoding.adapter.js";
import type { FileSourceDeps } from "./file-source.io.js";
import { readBuffer } from "./file-source.io.js";

export type { DiscoveredEntry } from "../../application/ports/discovery.port.js";
export type {
  FileItemResult,
  FileSourceError,
  FileSourceErrorCode,
  ReadFileItemOptions,
} from "../../application/ports/file-source.port.js";
export { FILE_SOURCE_ERROR_CODES } from "../../application/ports/file-source.port.js";
export type { FileSourceDeps } from "./file-source.io.js";

/** Object-type bits of a git mode (top 4 bits): 0o120000 symlink,
 * 0o160000 gitlink, 0o100000 regular. */
const FILE_TYPE_MASK = 0o17_0000;
const SYMLINK_MODE = 0o12_0000;
const GITLINK_MODE = 0o16_0000;

const nodeDeps: FileSourceDeps = {
  lstat,
  realpath,
  open: (absPath, flags) => open(absPath, flags),
};

/**
 * Builds a FileItem for a discovery entry, or returns a skip reason /
 * typed I/O error (does not throw — see the detector contract: errors are
 * result data, not exceptions).
 */
const sha256Of = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

const buildFileItem = (entry: DiscoveredEntry, buf: Buffer): FileItemResult => {
  const decoded = decodeFile(buf);
  if (!decoded.ok) {
    return { ok: false, reason: decoded.reason };
  }
  return {
    ok: true,
    item: {
      path: entry.path,
      absPath: entry.absPath,
      // node:crypto sha256 over the decoded text — ~2 orders of
      // magnitude faster than the pure-TS domain helper on file-sized
      // inputs (the domain sha256Hex stays for tiny id derivations).
      sha256: sha256Of(decoded.text),
      sizeBytes: buf.byteLength,
      text: decoded.text,
    },
  };
};

export const readFileItem = async (
  entry: DiscoveredEntry,
  opts: ReadFileItemOptions,
  deps: FileSourceDeps = nodeDeps,
): Promise<FileItemResult> => {
  if (entry.path.startsWith(BYTE_PATH_PREFIX))
    return { ok: false, error: { code: "file-path-encoding", message: "Path is not UTF-8" } };
  const fileType = entry.mode & FILE_TYPE_MASK;
  if (fileType === SYMLINK_MODE) {
    return { ok: false, reason: "symlink" };
  }
  if (fileType === GITLINK_MODE) {
    return { ok: false, reason: "submodule" };
  }

  const readStage = await readBuffer(entry, opts, deps);
  if (!readStage.ok) {
    return readStage;
  }
  return buildFileItem(entry, readStage.buf);
};
