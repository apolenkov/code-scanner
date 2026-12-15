// Staging names for gitleaks. gitleaks picks an unpacker by FILE NAME and
// skips files by extension and by certain names, so a few tracked names hide
// scannable content from it. Only the name of a staged copy changes — mode
// and the fs checks of the copy are untouched. A name that looks like an
// archive gets a second copy under a name that does not. gitleaks 8.30.1
// skips the names below outright (in any case), so each gets a readable name.

import { join } from "node:path";

const KIB = 1024;
/** Largest non-archive file renamed to a text name. Bigger ones keep their
 * name: the spec forbids renaming non-archive files over 1 MiB, and the
 * rename would only widen what gitleaks reads. */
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
const TEXT_RENAME_EXTENSIONS: ReadonlySet<string> = new Set([".bin", ".pdb", ".gltf", ".svg"]);
const TEXT_SUFFIX = ".codescan.txt";

/** Skipped by the gitleaks 8.30.1 default path allowlist by NAME alone,
 * whatever the content. gitleaks matches case-insensitively. These end the
 * path, so a text suffix is enough when the file is up to 1 MiB (go.* have
 * no left boundary, as in gitleaks). */
const END_ANCHORED_SKIPS: readonly RegExp[] = [
  /go\.(?:mod|sum|work(?:\.sum)?)$/iu,
  /(?:^|\/)gradlew(?:\.bat)?$/iu,
  /(?:^|\/)gradle\.lockfile$/iu,
  /(?:^|\/)mvnw(?:\.cmd)?$/iu,
  /(?:^|\/)\.mvn\/wrapper\/MavenWrapperDownloader\.java$/iu,
  /(?:^|\/)(?:deno\.lock|npm-shrinkwrap\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/iu,
  /(?:^|\/)(?:Pipfile|poetry)\.lock$/iu,
  /\.gem$/iu,
];
/** The same, but anywhere in the path: a suffix would keep the match, so the
 * staged name gets `.codescan` inside it. */
const INNER_SKIPS: readonly {
  readonly pattern: RegExp;
  readonly replacement: string;
}[] = [
  {
    pattern: /(verification-metadata)(\.xml)/giu,
    replacement: "$1.codescan$2",
  },
  {
    pattern: /(Database)(.refactorlog)/giu,
    replacement: "$1.codescan$2",
  },
];

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const extensionOf = (path: string): string => {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
};

const applyInnerSkips = (trackedPath: string): string =>
  INNER_SKIPS.reduce(
    (current, { pattern, replacement }) => current.replaceAll(pattern, replacement),
    trackedPath,
  );

const replaceArchiveExtension = (path: string): string | undefined => {
  const extension = extensionOf(path);
  if (ZIP_CONTAINER_EXTENSIONS.has(extension)) {
    return `${path}${ZIP_SUFFIX}`;
  }
  if (extension === TGZ_EXTENSION) {
    return `${path.slice(0, -TGZ_EXTENSION.length)}${TAR_GZ_EXTENSION}`;
  }
  return undefined;
};

const endAnchoredRelabel = (path: string, small: boolean): string | undefined =>
  small && END_ANCHORED_SKIPS.some((pattern) => pattern.test(path))
    ? `${path}${TEXT_SUFFIX}`
    : undefined;

const textRelabel = (path: string, small: boolean): string =>
  small && TEXT_RENAME_EXTENSIONS.has(extensionOf(path)) ? `${path}${TEXT_SUFFIX}` : path;

/** Name of the staged copy of a tracked path. `size` is the size of the
 * source file; `undefined` (not known yet) is read as "small", which is the
 * name used to group paths that could share one staging leaf. Only names
 * that look like archives are renamed whatever the size; every text rename
 * stops at 1 MiB. */
export const stagedName = (trackedPath: string, size: number | undefined): string => {
  const small = (size ?? 0) <= TEXT_RENAME_MAX_BYTES;
  const path = small ? applyInnerSkips(trackedPath) : trackedPath;
  return (
    endAnchoredRelabel(path, small) ?? replaceArchiveExtension(path) ?? textRelabel(path, small)
  );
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

/** Directory beside the staged tree that holds the text copies: no tracked
 * path can land there. */
export const TEXT_DIR = "text";
/** The dots that make gitleaks take a name for an archive. */
const ARCHIVE_DOT = /\.(?=zip|tar|rar|7z|gz|bz2|xz|zst|br|lz4|s2|sz|zz)/giu;

/** Staged name of the text copy, relative to the staged tree like every
 * staged name: the same directories under `TEXT_DIR/<index>`, so that two
 * files never share it, and no dot that reads as an archive extension. */
const textCopyName = (staged: string, index: number): string => {
  const cut = staged.lastIndexOf("/") + 1;
  const name = staged
    .slice(cut)
    .replaceAll(ARCHIVE_DOT, "_")
    .replace(SHORT_ARCHIVE_END, (end) => `_${end.slice(1)}`);
  return `../${TEXT_DIR}/${String(index)}/${staged.slice(0, cut)}${name}`;
};

/** Where one file is staged: the leaf, and the text copy of a leaf that
 * looks like an archive. */
export interface Targets {
  readonly leaf: string;
  readonly textCopy: string | undefined;
}

export interface PlanTargetsInput {
  readonly treeRoot: string;
  readonly trackedPath: string;
  readonly size: number;
  readonly index: number;
}

/** The staged names of one file and the paths they are written to. */
export const planTargets = ({
  treeRoot,
  trackedPath,
  size,
  index,
}: PlanTargetsInput): { readonly names: readonly string[]; readonly targets: Targets } => {
  const staged = stagedName(trackedPath, size);
  const copy = isArchiveName(staged) ? textCopyName(staged, index) : undefined;
  const at = (name: string): string => join(treeRoot, ...name.split("/"));
  return {
    names: copy === undefined ? [staged] : [staged, copy],
    targets: {
      leaf: at(staged),
      textCopy: copy === undefined ? undefined : at(copy),
    },
  };
};
