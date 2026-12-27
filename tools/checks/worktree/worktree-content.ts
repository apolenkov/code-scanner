// Compare the files used by the checks with the immutable commit blobs, not Git's stat cache.
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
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

interface CompareOptions {
  /** Git's core.fileMode: false when the execute permission on disk carries no meaning. */
  readonly fileMode: boolean;
}

const modeMatches = (diskMode: number, treeMode: string): boolean =>
  ((diskMode & USER_EXECUTABLE) !== 0) === (treeMode === "100755");

const readBlob = (path: string, mode: string, options: CompareOptions): Buffer | undefined => {
  if (mode === "120000") return readlinkSync(path, { encoding: "buffer" });
  // A FIFO substituted for a tracked file must not block the check.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (options.fileMode && !modeMatches(info.mode, mode))) {
      return undefined;
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
};

const blobMatches = (root: string, blob: TrackedBlob, options: CompareOptions): boolean => {
  const path = join(root, blob.path);
  try {
    // Never follow a substituted parent directory when reading tracked content.
    if (realpathSync(dirname(path)) !== dirname(path)) return false;
    const bytes = readBlob(path, blob.mode, options);
    return bytes !== undefined && blobId(bytes, blob.objectId) === blob.objectId;
  } catch {
    return false;
  }
};

/** Missing, unreadable, type-changed or content-changed blobs are all differences. */
export const compareTrackedContents = (
  root: string,
  entries: readonly string[],
  options: CompareOptions = { fileMode: true },
): readonly string[] => {
  const canonical = realpathSync(root);
  return entries
    .map(parseBlob)
    .filter((blob) => !blobMatches(canonical, blob, options))
    .map((blob) => blob.path);
};

const INDEX_ENTRY = /^(100644|100755|120000) ([0-9a-f]{40}|[0-9a-f]{64}) [0-3]\t([\s\S]+)$/u;

const indexPath = (entry: string): string => {
  const match = INDEX_ENTRY.exec(entry);
  if (match?.[PATH_GROUP] === undefined) {
    throw new Error("unsupported Git index entry; use a complete ordinary checkout");
  }
  return match[PATH_GROUP];
};

/** Compare the raw stage, mode, object identifier and path, rather than cached diff status. */
export const compareTrackedIndex = (
  tree: readonly string[],
  index: readonly string[],
): readonly string[] => {
  const expected = new Set(
    tree.map(parseBlob).map(({ mode, objectId, path }) => `${mode} ${objectId} 0\t${path}`),
  );
  const actual = new Set(index);
  if (expected.size !== tree.length || actual.size !== index.length) {
    throw new Error("duplicate Git tree or index entries; use a complete ordinary checkout");
  }
  const missing = [...expected].filter((entry) => !actual.has(entry));
  const unexpected = index.filter((entry) => !expected.has(entry));
  return [...new Set([...missing, ...unexpected].map(indexPath))].toSorted((left, right) =>
    left.localeCompare(right),
  );
};
