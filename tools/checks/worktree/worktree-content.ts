// Compare the files used by the checks with the immutable commit blobs, not Git's stat cache.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

const TREE_ENTRY = /^(100644|100755|120000) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/u;
const SHA1_LENGTH = 40;
const PATH_GROUP = 3;
const USER_EXECUTABLE = 0o100;

interface TrackedBlob {
  readonly mode: string;
  readonly objectId: string;
  readonly path: string;
}

const parseBlob = (entry: string): TrackedBlob => {
  const match = TREE_ENTRY.exec(entry);
  if (match?.[1] === undefined || match[2] === undefined || match[PATH_GROUP] === undefined) {
    throw new Error("unsupported tracked tree entry; use a complete ordinary checkout");
  }
  return { mode: match[1], objectId: match[2], path: match[PATH_GROUP] };
};

const blobId = (bytes: Buffer, objectId: string): string =>
  createHash(objectId.length === SHA1_LENGTH ? "sha1" : "sha256")
    .update(`blob ${String(bytes.length)}\0`)
    .update(bytes)
    .digest("hex");

const readBlob = (path: string, mode: string): Buffer | undefined => {
  const info = lstatSync(path);
  if (mode === "120000") {
    return info.isSymbolicLink() ? readlinkSync(path, { encoding: "buffer" }) : undefined;
  }
  if (!info.isFile() || ((info.mode & USER_EXECUTABLE) !== 0) !== (mode === "100755")) {
    return undefined;
  }
  return readFileSync(path);
};

const blobMatches = (root: string, blob: TrackedBlob): boolean => {
  const path = join(root, blob.path);
  try {
    // Never follow a substituted parent directory when reading tracked content.
    if (realpathSync(dirname(path)) !== dirname(path)) return false;
    const bytes = readBlob(path, blob.mode);
    return bytes !== undefined && blobId(bytes, blob.objectId) === blob.objectId;
  } catch {
    return false;
  }
};

/** Missing, unreadable, type-changed or content-changed blobs are all differences. */
export const compareTrackedContents = (
  root: string,
  entries: readonly string[],
): readonly string[] => {
  const canonical = realpathSync(root);
  return entries
    .map(parseBlob)
    .filter((blob) => !blobMatches(canonical, blob))
    .map((blob) => blob.path);
};
