import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { defineErrorType } from "../../args/error-type.js";
import { UiApiError } from "../add-stream/api.js";

const HTTP = { forbidden: 403, notFound: 404, unprocessable: 422 } as const;
const SECRET_DIRECTORIES = new Set([".ssh", ".gnupg", ".aws", ".code-scanner"]);

interface UiFsError extends UiApiError {
  readonly name: "UiApiError";
}

const UiFsError = defineErrorType<[code: string, message: string, status: number], UiFsError>(
  "UiApiError",
  ([code, message, status], make) =>
    Object.assign(make(message), { code, status, details: undefined }),
  UiApiError.prototype,
  "UiFsError",
);

export const outsideHome = (): never => {
  throw new UiFsError("outside-home", "directory is outside the allowed home tree", HTTP.forbidden);
};

const isInside = (home: string, path: string): boolean => {
  const rel = relative(home, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

export const assertInsideHome = (home: string, path: string): void => {
  if (!isInside(home, path)) outsideHome();
};

export const isSecretName = (name: string): boolean => SECRET_DIRECTORIES.has(name.toLowerCase());

export const isSecretPath = (home: string, path: string): boolean =>
  relative(home, path).split(sep).some(isSecretName);

export const fsCode = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

// A missing path must not reveal whether its external target exists:
// resolve through the nearest existing ancestor so a path behind an
// outside symlink answers 403 like its present sibling, not 404.
const nearestExistingAncestor = async (requested: string): Promise<string> => {
  const ancestor = dirname(requested);
  if (dirname(ancestor) === ancestor) return realpath(ancestor);
  try {
    return await realpath(ancestor);
  } catch (error) {
    if (fsCode(error) !== "ENOENT" && fsCode(error) !== "ENOTDIR") throw error;
    return nearestExistingAncestor(ancestor);
  }
};

const directoryError = (error: unknown): never => {
  if (error instanceof UiApiError) throw error;
  const status = fsCode(error) === "ENOENT" ? HTTP.notFound : HTTP.unprocessable;
  throw new UiFsError("not-directory", "directory is unavailable", status);
};

export const fsDirectoryOperation = async <T>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    return directoryError(error);
  }
};

const assertDirectory = async (path: string): Promise<void> => {
  if (!(await stat(path)).isDirectory()) {
    throw new UiFsError("not-directory", "path is not a directory", HTTP.unprocessable);
  }
};

export const resolveFsDirectory = async (
  homeDir: string,
  requested: string,
): Promise<{ home: string; path: string }> => {
  if (!isAbsolute(requested) || requested.includes("\0")) {
    throw new UiApiError("invalid-request", "path must be absolute and contain no NUL");
  }
  return fsDirectoryOperation(async () => {
    const home = await realpath(homeDir);
    const lexical = resolve(requested);
    if (!isInside(home, lexical) && !isInside(resolve(homeDir), lexical)) outsideHome();
    if (isSecretPath(home, lexical) || isSecretPath(resolve(homeDir), lexical)) outsideHome();
    const path = await realpath(requested).catch(async (error: unknown) => {
      if (fsCode(error) !== "ENOENT" && fsCode(error) !== "ENOTDIR") throw error;
      assertInsideHome(home, await nearestExistingAncestor(requested));
      throw error;
    });
    assertInsideHome(home, path);
    if (isSecretPath(home, path)) outsideHome();
    await assertDirectory(path);
    return { home, path };
  });
};
