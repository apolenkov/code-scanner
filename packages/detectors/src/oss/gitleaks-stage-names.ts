// Staging names for gitleaks. gitleaks picks an unpacker by FILE NAME and
// applies its path allowlist by extension, so a few tracked names hide
// scannable content from it. Only the name of the staged copy changes —
// bytes, mode and the fs checks of the copy are untouched.

const KIB = 1024;
/** Largest non-archive binary renamed to text. Bigger ones keep their name:
 * they are rare, and the rename would only widen what gitleaks reads. */
const TEXT_RENAME_MAX_BYTES = KIB * KIB;

/** Plain zip containers under a name gitleaks does not unpack. */
const ZIP_CONTAINER_EXTENSIONS: ReadonlySet<string> = new Set([
  ".docx",
  ".xlsx",
  ".pptx",
  ".odt",
  ".jar",
  ".war",
  ".whl",
  ".nupkg",
]);
const ZIP_SUFFIX = ".zip";

/** `.tgz` is a tar.gz that gitleaks only unpacks as `.tar.gz`. */
const TGZ_EXTENSION = ".tgz";
const TAR_GZ_EXTENSION = ".tar.gz";

/** Not archives: the default gitleaks path allowlist skips them by
 * extension whatever the content. Images and fonts are deliberately absent.
 * `.dll` is absent too (checked on gitleaks 8.30.1): gitleaks also skips any
 * file whose first bytes carry an `application/*` signature (PE `MZ`, ELF,
 * zip, gzip...) whatever its name, and every real DLL starts with `MZ`, so
 * the rename would never get one scanned. The rename helps only files without
 * such a signature (a PDB, a glTF, an SVG, a headerless `.bin` do get
 * scanned). */
const TEXT_RENAME_EXTENSIONS: ReadonlySet<string> = new Set([
  ".bin",
  ".pdb",
  ".gltf",
  ".svg",
]);
const TEXT_SUFFIX = ".codescan.txt";

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
};

/** Name of the staged copy of a tracked path. `size` is the size of the
 * source file; `undefined` (not known yet) is read as "small", which is the
 * name used to group paths that could share one staging leaf. */
export const stagedName = (
  trackedPath: string,
  size: number | undefined,
): string => {
  const extension = extensionOf(trackedPath);
  if (ZIP_CONTAINER_EXTENSIONS.has(extension)) {
    return `${trackedPath}${ZIP_SUFFIX}`;
  }
  if (extension === TGZ_EXTENSION) {
    return `${trackedPath.slice(0, -TGZ_EXTENSION.length)}${TAR_GZ_EXTENSION}`;
  }
  return TEXT_RENAME_EXTENSIONS.has(extension) &&
    (size ?? 0) <= TEXT_RENAME_MAX_BYTES
    ? `${trackedPath}${TEXT_SUFFIX}`
    : trackedPath;
};

/** Names gitleaks takes for an archive (checked on 8.30.1): one of these
 * extensions anywhere in the file name, in any case. It reads such a file
 * only as an archive, so without `--max-archive-depth` it is not read at all.
 * The short forms count at the end of a name. A tree with no such name has
 * nothing for the flag to open. */
const ARCHIVE_IN_NAME = /\.(?:zip|tar|rar|7z|gz|bz2|xz|zst|br|lz4|s2|sz|zz)/iu;
const SHORT_ARCHIVE_END = /\.(?:tgz|tbz2?|txz|tzst|lz)$/iu;

export const isArchiveName = (stagedPath: string): boolean => {
  const name = stagedPath.slice(stagedPath.lastIndexOf("/") + 1);
  return ARCHIVE_IN_NAME.test(name) || SHORT_ARCHIVE_END.test(name);
};
