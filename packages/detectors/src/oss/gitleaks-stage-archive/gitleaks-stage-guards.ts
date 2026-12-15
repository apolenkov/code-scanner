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

/** Class-free StageCollisionError with a stable constructor.name. */
export interface StageCollisionError extends Error {
  readonly name: "StageCollisionError";
}

const stageCollisionErrorPrototype = Object.create(Error.prototype, {
  name: { value: "StageCollisionError" },
}) as StageCollisionError;

const stageCollisionErrorCtor = function (options: ErrorOptions): StageCollisionError {
  return Reflect.construct(
    Error,
    ["staging leaf already taken by a case/NFC twin", options],
    stageCollisionErrorCtor,
  ) as StageCollisionError;
};

Reflect.set(stageCollisionErrorCtor, "prototype", stageCollisionErrorPrototype);
Reflect.defineProperty(stageCollisionErrorCtor, "name", { value: "StageCollisionError" });
Reflect.defineProperty(stageCollisionErrorPrototype, "constructor", {
  value: stageCollisionErrorCtor,
  writable: true,
  configurable: true,
});

export const StageCollisionError = stageCollisionErrorCtor as unknown as {
  new (options: ErrorOptions): StageCollisionError;
  (options: ErrorOptions): StageCollisionError;
  readonly prototype: StageCollisionError;
};

export const stageCollisionError = (options: ErrorOptions): StageCollisionError =>
  new StageCollisionError(options);
