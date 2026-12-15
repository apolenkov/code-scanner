// Path-shape and containment guards for the gitleaks staging tree.
import { isAbsolute, relative, sep } from "node:path";

export const isPathWithinRoot = (root: string, path: string): boolean => {
  const relativePath = relative(root, path);
  return (
    relativePath !== "" &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  );
};

/** Path-shape gate before any fs touch: no NUL, no empty/./../ segments,
 * no backslash or drive-letter games on Windows separators. */
export const cleanSegments = (trackedPath: string): readonly string[] | undefined => {
  const segments = trackedPath.split("/");
  const dirty =
    trackedPath.includes("\0") ||
    segments.some((segment) => !segment || segment === "." || segment === "..") ||
    (sep === "\\" && segments.some((segment) => segment.includes("\\") || segment.includes(":")));
  return dirty ? undefined : segments;
};
