// Bounded read of an untrusted file: regular non-symlink file only,
// O_NOFOLLOW|O_NONBLOCK so a swapped-in FIFO or symlink cannot hang or
// redirect the read, and never more than `maxBytes` buffered. Shared by the
// config file and the scan baseline file; error text never carries content.

import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

import { readCapped } from "./read-capped.js";

/** The path is not a regular file within the size cap; `message` is the
 * caller's wording, so each consumer keeps its own error text. */
export interface NotBoundedFileError extends Error {
  readonly name: "NotBoundedFileError";
}

const notBoundedFileErrorMarker = function (): void {
  throw new Error("use notBoundedFileError()");
};
const notBoundedFileErrorType: typeof notBoundedFileErrorMarker = new Proxy(
  notBoundedFileErrorMarker,
  {
    get: (target, property): unknown => {
      if (property === "prototype") return notBoundedFileErrorPrototype;
      if (property === "name") return "NotBoundedFileError";
      return (target as unknown as Record<PropertyKey, unknown>)[property];
    },
  },
);
const notBoundedFileErrorPrototype = Object.create(Error.prototype, {
  constructor: {
    value: notBoundedFileErrorType,
    writable: true,
    enumerable: false,
    configurable: true,
  },
}) as NotBoundedFileError;

export const NotBoundedFileError = notBoundedFileErrorType;

const notBoundedFileError = (message: string): NotBoundedFileError =>
  Object.assign(
    Reflect.construct(Error, [message], notBoundedFileErrorType) as NotBoundedFileError,
    { name: "NotBoundedFileError" as const },
  );

export const readBoundedText = async (
  path: string,
  maxBytes: number,
  message: string,
): Promise<string> => {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > maxBytes) {
    throw notBoundedFileError(message);
  }
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const live = await handle.stat();
    if (!live.isFile() || live.dev !== stat.dev || live.ino !== stat.ino || live.size > maxBytes) {
      throw notBoundedFileError(message);
    }
    const buf = await readCapped(handle, maxBytes + 1);
    if (buf.byteLength > maxBytes) {
      throw notBoundedFileError(message);
    }
    return buf.toString("utf8");
  } finally {
    await handle.close();
  }
};
