// Static surface of `code-scanner ui`: serves the dashboard SPA
// build (apps/dashboard/dist, injected as staticDir) from loopback. Path
// resolution is lexical-containment under the bundle root — traversal and
// backslash forms are rejected — then the shared contained-open
// (contained-file.ts, the pattern shared with serve.ts) canonicalizes via realpath
// and re-checks containment, so a symlink (leaf or parent dir) cannot
// escape the bundle, and the response streams the verified descriptor.
// Extensionless misses fall back to index.html so client-side routes
// survive reload. Every response is `no-store` + `default-src 'self'`:
// the dashboard renders masked but still sensitive finding data.

import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import type { ContainedFile } from "../args/contained-file.js";
import { openContainedFile, orUndefined } from "../args/contained-file.js";
import { createStateCell } from "../scan-command/state-cell.js";
import { sendUiError, UI_CSP } from "./scan-deps/security.js";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};
const MIME_DEFAULT = "application/octet-stream";
const INDEX_HTML = "index.html";
const BUNDLE_MISSING = "dashboard bundle not found — build @codescan/dashboard first";

// Canonical root per bundle dir — canonicalized once, not per request.
// Only successes are memoized: a bundle built while the server runs is
// still picked up, and a root swapped for a symlink mid-run resolves
// against the stale canonical base, which fails closed.
const canonicalRoots = createStateCell<ReadonlyMap<string, Promise<string | undefined>>>(new Map());

const cacheRoot = (root: string, resolved: Promise<string | undefined>): void => {
  canonicalRoots.set(new Map([...canonicalRoots.get(), [root, resolved]]));
};

const forgetRoot = (root: string): void => {
  canonicalRoots.set(new Map(Array.from(canonicalRoots.get()).filter(([key]) => key !== root)));
};

const canonicalRootOf = (root: string): Promise<string | undefined> => {
  const cached = canonicalRoots.get().get(root);
  if (cached !== undefined) {
    return cached;
  }
  const resolved = orUndefined(realpath(resolve(root)));
  void resolved.then((value) => {
    if (value === undefined) {
      forgetRoot(root);
    }
  });
  cacheRoot(root, resolved);
  return resolved;
};

const HTTP = {
  ok: 200,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  unavailable: 503,
} as const;

/**
 * Candidate locations of the dashboard bundle relative to the importing
 * module's URL — same layout reasoning as viewer-template.ts:
 * 1. dev: apps/cli/src → apps/dashboard/dist
 * 2. emitted, self-contained: apps/cli/dist/apps/cli/src →
 *    apps/cli/dist/dashboard (copied asset)
 * 3. emitted inside the monorepo without a copy step:
 *    apps/cli/dist/apps/cli/src → apps/dashboard/dist
 * @testOnly
 */
export const uiStaticDirCandidates = (moduleUrl: string): readonly string[] =>
  ["../../dashboard/dist", "../../../dashboard", "../../../../../dashboard/dist"].map((relative) =>
    fileURLToPath(new URL(relative, moduleUrl)),
  );

/** First existing bundle dir; undefined when the dashboard was never built. */
export const resolveUiStaticDir = (moduleUrl: string): string | undefined =>
  uiStaticDirCandidates(moduleUrl).find((path) => existsSync(path));

/** Resolves a request path under root; undefined when it escapes.
 * Backslashes are rejected outright — a Windows-style `..\` must never
 * reach resolve(), and the dashboard bundle contains no such names. */
const resolveInside = (root: string, urlPath: string): string | undefined => {
  const decoded = decodeURIComponent(urlPath);
  if (decoded.includes("\\") || decoded.includes("\0")) {
    return undefined;
  }
  const rel = decoded === "/" ? INDEX_HTML : decoded.replace(/^\/+/, "");
  const abs = resolve(root, rel);
  return abs === resolve(root) || abs.startsWith(resolve(root) + sep) ? abs : undefined;
};

const resolveSafely = (root: string, urlPath: string): string | undefined => {
  try {
    return resolveInside(root, urlPath);
  } catch {
    return undefined; // malformed % escapes
  }
};

const escapeForbidden = (res: ServerResponse): void => {
  sendUiError(res, HTTP.forbidden, { code: "forbidden", message: "path escapes the bundle" });
};

const sendFile = async (
  req: IncomingMessage,
  res: ServerResponse,
  file: ContainedFile,
): Promise<void> => {
  res.writeHead(HTTP.ok, {
    "content-type": MIME_TYPES[extname(file.real)] ?? MIME_DEFAULT,
    "content-length": file.info.size,
    "cache-control": "no-store",
    "content-security-policy": UI_CSP,
    "x-content-type-options": "nosniff",
  });
  if (req.method === "HEAD") {
    await file.handle.close();
    res.end();
    return;
  }
  // Streams from the verified fd (autoClose closes the handle).
  await pipeline(file.handle.createReadStream(), res).catch(() => {
    res.destroy(); // client disconnected mid-stream — nothing actionable
  });
};

const sendIndex = async (
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
): Promise<void> => {
  const file = await openContainedFile(root, resolve(root, INDEX_HTML));
  if (file === "forbidden") {
    escapeForbidden(res);
    return;
  }
  if (file === "missing") {
    sendUiError(res, HTTP.unavailable, { code: "static-unavailable", message: BUNDLE_MISSING });
    return;
  }
  await sendFile(req, res, file);
};

interface MissingOrIndexInput {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly canonicalRoot: string | undefined;
  readonly pathname: string;
}

/** The request path resolved to nothing servable. SPA fallback: only
 * extensionless paths are client routes; a missing asset (app.js,
 * favicon.ico) is an honest 404, not HTML. An unresolvable root means no
 * bundle at all — the fallback answers 503. */
const sendMissingOrIndex = async ({
  req,
  res,
  canonicalRoot,
  pathname,
}: MissingOrIndexInput): Promise<void> => {
  if (extname(pathname) !== "") {
    sendUiError(res, HTTP.notFound, { code: "not-found", message: "asset not found" });
    return;
  }
  if (canonicalRoot === undefined) {
    sendUiError(res, HTTP.unavailable, { code: "static-unavailable", message: BUNDLE_MISSING });
    return;
  }
  await sendIndex(req, res, canonicalRoot);
};

const openStaticFile = async (
  root: string,
  pathname: string,
): Promise<{
  readonly file: ContainedFile | "missing" | "forbidden";
  readonly canonicalRoot: string | undefined;
}> => {
  const abs = resolveSafely(root, pathname);
  if (abs === undefined) {
    return { file: "forbidden", canonicalRoot: undefined };
  }
  // Canonical bundle root — the contained open compares realpaths, so
  // the base must be canonical too (a tmpdir-style root sits behind
  // /var → /private/var). An unresolvable root means no bundle at all:
  // the path reads as missing and the SPA fallback answers 404/503 as
  // usual.
  const canonicalRoot = await canonicalRootOf(root);
  const file =
    canonicalRoot === undefined
      ? ("missing" as const)
      : await openContainedFile(canonicalRoot, abs);
  return { file, canonicalRoot };
};

/**
 * Serves one static request under `root`. GET/HEAD only — the security
 * gate already rejected everything else, so anything reaching here with
 * another method is a router bug and answers 405.
 */
export const serveUiStatic = async (
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
): Promise<void> => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendUiError(res, HTTP.methodNotAllowed, {
      code: "method-not-allowed",
      message: "static surface serves GET/HEAD only",
    });
    return;
  }
  const pathname = (req.url ?? "/").split("?")[0] ?? "/";
  const { file, canonicalRoot } = await openStaticFile(root, pathname);
  if (file === "forbidden") {
    escapeForbidden(res);
    return;
  }
  if (file !== "missing") {
    await sendFile(req, res, file);
    return;
  }
  // The 404-vs-fallback call must read the extension from the same
  // decoded path the lookup used: extname of the raw pathname misses a
  // percent-encoded dot ("/app%2Ejs" looks extensionless but resolves
  // to the missing "/app.js"). Decoding cannot throw here —
  // resolveSafely just decoded this same string.
  await sendMissingOrIndex({
    req,
    res,
    canonicalRoot,
    pathname: decodeURIComponent(pathname),
  });
};
