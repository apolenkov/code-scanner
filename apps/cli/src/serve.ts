// `code-scanner serve <report-dir>` (spec catalog-report-viewer "serve command"):
// static node:http server bound to loopback only — a report directory is
// sensitive even masked, so it MUST NOT be reachable from the network.
// Every request first passes the shared Host/Origin gate (ui/security.ts),
// plus the UI token when one is set (default in the CLI — the report is
// owner-only on disk, so other local OS users must not read it here):
// foreign or missing Host, a wrong port and a mismatched Origin are
// refused before any file is touched — cross-site reads and DNS
// rebinding get nothing. Path traversal is then rejected twice:
// lexically by resolving under the root, and on canonical realpaths so
// a symlink (the file itself or any parent) cannot escape; only the
// canonical path is served. "/" maps to index.html. No third-party
// dependencies.

import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";

import { openContainedFile, orUndefined } from "./contained-file.js";
import {
  createUiSession,
  gateUiRequest,
  sendUiSessionBootstrap,
} from "./ui/security.js";

export const DEFAULT_SERVE_PORT = 8080;
const LOOPBACK = "127.0.0.1";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const MIME_DEFAULT = "application/octet-stream";

/** CSP for served report content — separate from the dashboard policy:
 * the viewer is a single-file build with every script and style inlined,
 * so only `unsafe-inline` script/style pass; every other source
 * (connect, img, font, frame, object) collapses to 'none'. This narrows
 * the blast radius of report content, not the attack surface of script
 * injection itself. */
const VIEWER_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

/** Security headers every response of this server carries: nosniff so a
 * stored artifact can never be reinterpreted, and the viewer CSP so an
 * HTML/JS/SVG file inside a report renders in a maximally restricted
 * context (no framing, no network, no plugins). */
const SECURITY_HEADERS = {
  "content-security-policy": VIEWER_CSP,
  "x-content-type-options": "nosniff",
} as const;

const HTTP = {
  ok: 200,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  internalError: 500,
} as const;

class ServeError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ServeError";
  }
}

/** Handle returned by serve(); tests type it explicitly. */
export interface ServeHandle {
  /** Loopback URL the user opens in a browser. */
  readonly url: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

interface ServeOptions {
  readonly port?: number;
  /** Shared secret (same token mode as `ui`); undefined leaves the gate
   * open — the CLI mints one by default, see main.ts. */
  readonly token?: string;
}

interface GateState {
  port: number;
  readonly token?: string;
  readonly session?: ReturnType<typeof createUiSession>;
}

/** Resolves a request path under root; undefined when it escapes. */
const resolveInside = (root: string, urlPath: string): string | undefined => {
  const decoded = decodeURIComponent(urlPath);
  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const abs = resolve(root, rel);
  return abs === root || abs.startsWith(root + sep) ? abs : undefined;
};

const respond = (res: ServerResponse, status: number, body: string): void => {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    ...SECURITY_HEADERS,
  });
  res.end(body);
};

/** resolveInside that maps malformed %-escapes to "outside" (403). */
const resolveSafely = (root: string, urlPath: string): string | undefined => {
  try {
    return resolveInside(root, urlPath);
  } catch {
    return undefined;
  }
};

/** Request path → lexical resolve under root → contained open (the
 * shared primitive — realpath containment, symlink escape refused,
 * open+fstat identity match). */
const handler =
  (root: string) =>
  async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      respond(res, HTTP.methodNotAllowed, "method not allowed");
      return;
    }
    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
    const abs = resolveSafely(root, urlPath);
    if (abs === undefined) {
      respond(res, HTTP.forbidden, "forbidden");
      return;
    }
    const file = await openContainedFile(root, abs);
    if (typeof file === "string") {
      const forbidden = file === "forbidden";
      respond(
        res,
        forbidden ? HTTP.forbidden : HTTP.notFound,
        forbidden ? "forbidden" : "not found",
      );
      return;
    }
    res.writeHead(HTTP.ok, {
      "content-type": MIME_TYPES[extname(file.real)] ?? MIME_DEFAULT,
      "content-length": file.info.size,
      // Report content stays sensitive — never let a browser cache it.
      "cache-control": "no-store",
      ...SECURITY_HEADERS,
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

/** createServer listener: the Host/Origin gate runs first — a denied
 * request must not touch the fs. */
const requestListener =
  (root: string, gateState: GateState) =>
  (req: IncomingMessage, res: ServerResponse): void => {
    const options = {
      port: gateState.port,
      ...(gateState.token === undefined ? {} : { token: gateState.token }),
      ...(gateState.session === undefined
        ? {}
        : { session: gateState.session }),
    };
    const denied = gateUiRequest(req, options);
    if (denied !== undefined) {
      respond(res, denied.status, denied.message);
      return;
    }
    // Token mode: `GET /?token=` becomes a session cookie + redirect.
    if (sendUiSessionBootstrap(req, res, options)) {
      return;
    }
    handler(root)(req, res).catch(() => {
      if (!res.headersSent) {
        respond(res, HTTP.internalError, "internal error");
      } else {
        res.destroy();
      }
    });
  };

/** listen() on the loopback port; bind failures map to ServeError. */
const listenLoopback = (server: Server, port: number): Promise<void> =>
  new Promise<void>((resolveListen, rejectListen) => {
    const onListenError = (error: NodeJS.ErrnoException): void => {
      rejectListen(
        new ServeError(
          error.code === "EADDRINUSE"
            ? `port ${port} is already in use — try --port ${port + 1}`
            : `cannot start serve on ${LOOPBACK}:${port} — ${error.message}`,
          { cause: error },
        ),
      );
    };
    server.once("error", onListenError);
    server.listen(port, LOOPBACK, () => {
      // Remove only the listen-failure handler: a blanket
      // removeAllListeners("error") would strip listeners other components
      // installed on the same server.
      server.off("error", onListenError);
      resolveListen();
    });
  });

/**
 * Serves `reportDir` on 127.0.0.1. `port: 0` picks a free port (tests).
 * Throws ServeError when the directory is missing or the port is taken.
 */
export const serveReport = async (
  reportDir: string,
  options: ServeOptions = {},
): Promise<ServeHandle> => {
  // Canonical root — request containment compares realpaths, so the base
  // must be canonical too (e.g. macOS tmpdir lives behind /var →
  // /private/var).
  const root = await orUndefined(realpath(resolve(reportDir)));
  const info = root === undefined ? undefined : await orUndefined(stat(root));
  if (root === undefined || !info?.isDirectory()) {
    throw new ServeError(`report directory not found: ${reportDir}`);
  }
  const port = options.port ?? DEFAULT_SERVE_PORT;
  const gateState: GateState = {
    port,
    ...(options.token === undefined ? {} : { token: options.token }),
    session: createUiSession(options.token),
  };
  const server: Server = createServer(requestListener(root, gateState));
  await listenLoopback(server, port);
  const address = server.address();
  const boundPort =
    typeof address === "object" && address !== null ? address.port : port;
  // Port 0 resolves to the real bound port only now; no request could
  // have been handled before listen() succeeded, so this lands first.
  gateState.port = boundPort;
  return {
    url: `http://${LOOPBACK}:${boundPort}/`,
    port: boundPort,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) =>
          error === undefined ? resolveClose() : rejectClose(error),
        );
        // Idle keep-alive sockets keep server.close() waiting forever.
        server.closeAllConnections();
      }),
  };
};
