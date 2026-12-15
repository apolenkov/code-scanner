// Shared response helpers for the two static servers: lexical resolve wrapper
// and streaming a verified contained descriptor.
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";

import type { ContainedFile } from "../args/contained-file.js";

const HTTP_OK = 200;

export const resolveSafely = (
  root: string,
  urlPath: string,
  resolveInside: (root: string, urlPath: string) => string | undefined,
): string | undefined => {
  try {
    return resolveInside(root, urlPath);
  } catch {
    return undefined;
  }
};

export interface ContainedFileResponse {
  readonly file: ContainedFile;
  readonly contentType: string;
  readonly extraHeaders: Readonly<Record<string, string>>;
}

export const sendContainedFile = async (
  req: IncomingMessage,
  res: ServerResponse,
  response: ContainedFileResponse,
): Promise<void> => {
  const { file, contentType, extraHeaders } = response;
  res.writeHead(HTTP_OK, {
    "content-type": contentType,
    "content-length": file.info.size,
    // Report content stays sensitive — never let a browser cache it.
    "cache-control": "no-store",
    ...extraHeaders,
  });
  if (req.method === "HEAD") {
    await file.handle.close();
    res.end();
    return;
  }
  // Streams from the verified fd (autoClose closes the handle).
  await pipeline(file.handle.createReadStream(), res).catch(() => {
    // Client disconnected mid-stream — nothing actionable.
    res.destroy();
  });
};
