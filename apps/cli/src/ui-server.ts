// `code-scanner ui` server (plan §P6): loopback node:http composition —
// security gate (ui-security) → /api/* dispatch with SSE progress →
// dashboard static dist (ui-static). No framework, no CORS, loopback only.
//
// Reads come from the injected UiReadStore port (ui-dto); writes go to the
// injected RunManager (P7 seam — absent → 503 run-manager-unavailable).

import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";

import type { PreflightDeps } from "./preflight.js";
import { isUiApiError, UiApiError } from "./ui-api.js";
import type { ContextBlobReader } from "./ui-context.js";
import type { DriftProbe, UiReadStore } from "./ui-dto.js";
import type { UiRouteContext } from "./ui-routes.js";
import { dispatchUiApi } from "./ui-routes.js";
import type { RunManager } from "./ui-run-operations.js";
import {
  createUiSession,
  gateUiRequest,
  sendUiError,
  sendUiSessionBootstrap,
  sendUiUnauthorizedPage,
  wantsHtml,
} from "./ui-security.js";
import { uiScanProgress } from "./ui-sse.js";
import { serveUiStatic } from "./ui-static.js";
import type { StreamChecker } from "./ui-stream-check.js";
import { createStreamChecker } from "./ui-stream-check.js";

export const DEFAULT_UI_PORT = 7070;

const LOOPBACK_HOST = "127.0.0.1";
const BODY_LIMIT_BYTES = 65_536;

const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_INTERNAL = 500;

interface UiServerOptions {
  readonly store: UiReadStore;
  readonly runManager?: RunManager;
  readonly staticDir: string;
  readonly token?: string;
  readonly port?: number;
  readonly driftProbe?: DriftProbe;
  /** Test seam for the context blob source; production reads git. */
  readonly readContextBlob?: ContextBlobReader;
  readonly now?: () => number;
  readonly homeDir?: () => string;
  /** Process env for `?check=1` probes; defaults to process.env. */
  readonly env?: NodeJS.ProcessEnv;
  /** Preflight exec/url/exists overrides for `?check=1` (tests). */
  readonly preflightDeps?: Partial<Omit<PreflightDeps, "env">>;
  /** Direct `?check=1` checker override (tests). */
  readonly streamCheck?: StreamChecker;
}

interface UiServerHandle {
  readonly url: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

const sendError = (res: ServerResponse, error: unknown): void => {
  if (isUiApiError(error)) {
    sendUiError(res, error.status, error.code, error.message, error.details);
    return;
  }
  sendUiError(res, HTTP_INTERNAL, "internal", "internal error");
};

const tooLargeError = (): UiApiError =>
  new UiApiError(
    "payload-too-large",
    `request body exceeds ${String(BODY_LIMIT_BYTES)} bytes`,
  );

const resolveJsonBody = (
  chunks: readonly Buffer[],
  resolveBody: (value: unknown) => void,
  rejectBody: (error: unknown) => void,
): void => {
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw === "") {
    resolveBody({});
    return;
  }
  try {
    resolveBody(JSON.parse(raw));
  } catch {
    rejectBody(
      new UiApiError("invalid-json", "request body is not valid JSON"),
    );
  }
};

/** Grace for the client to read a 413 before the socket is dropped. */
const OVERSIZE_LINGER_MS = 500;

/** @testOnly Direct body-reader settle checks for aborted uploads. */
export const readJsonBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolveBody, rejectBody) => {
    const state = { size: 0, failed: false };
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      if (state.failed) {
        // Past the cap the chunks are dropped; the 413 handler closes the
        // connection once the response is flushed.
        return;
      }
      state.size += chunk.length;
      if (state.size > BODY_LIMIT_BYTES) {
        state.failed = true;
        rejectBody(tooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (state.failed) {
        rejectBody(tooLargeError());
        return;
      }
      resolveJsonBody(chunks, resolveBody, rejectBody);
    });
    req.on("error", rejectBody);
    // A client that gives up mid-upload never emits "end" — settle the
    // promise instead of parking the handler on a dead connection. The
    // socket error is not guaranteed to reach `req`, so close without
    // readableEnded means the body read aborted — under the cap that is
    // an invalid request, past it the 413 error still wins.
    req.on("close", () => {
      if (state.failed) {
        rejectBody(tooLargeError());
        return;
      }
      if (!req.readableEnded) {
        rejectBody(new UiApiError("invalid-request", "request body aborted"));
      }
    });
  });

const handleRequest = async (
  ctx: UiRouteContext,
  staticDir: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    await dispatchUiApi(ctx, req, res, url, uiScanProgress);
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    await serveUiStatic(req, res, staticDir);
    return;
  }
  sendUiError(
    res,
    HTTP_METHOD_NOT_ALLOWED,
    "method-not-allowed",
    "method not allowed",
  );
};

type UiGateOptions = Parameters<typeof gateUiRequest>[1];

const gateOptions = (
  port: number,
  token: string | undefined,
  session: ReturnType<typeof createUiSession>,
): UiGateOptions => ({
  port,
  ...(token === undefined ? {} : { token }),
  ...(session === undefined ? {} : { session }),
});

const handleGatedRequest = (
  ctx: UiRouteContext,
  staticDir: string,
  options: UiGateOptions,
  req: IncomingMessage,
  res: ServerResponse,
): void => {
  const denied = gateUiRequest(req, options);
  if (denied !== undefined) {
    if (denied.code === "unauthorized" && wantsHtml(req)) {
      sendUiUnauthorizedPage(req, res);
      return;
    }
    sendUiError(res, denied.status, denied.code, denied.message);
    return;
  }
  if (sendUiSessionBootstrap(req, res, options)) {
    return;
  }
  handleRequest(ctx, staticDir, req, res).catch((error: unknown) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (isUiApiError(error) && error.code === "payload-too-large") {
      // Do not keep reading an oversize upload: answer, keep discarding the
      // tail for a short grace (an immediate destroy sends an RST that can
      // discard the 413 client-side), then drop the connection.
      res.setHeader("Connection", "close");
      res.once("finish", () => {
        setTimeout(() => req.destroy(), OVERSIZE_LINGER_MS).unref();
      });
    }
    sendError(res, error);
  });
};

const toRouteContext = (options: UiServerOptions): UiRouteContext => ({
  store: options.store,
  // The context endpoint serves file lines: closed without a token.
  contextEnabled: options.token !== undefined && options.token !== "",
  ...(options.readContextBlob === undefined
    ? {}
    : { readContextBlob: options.readContextBlob }),
  ...(options.runManager === undefined
    ? {}
    : { runManager: options.runManager }),
  ...(options.driftProbe === undefined
    ? {}
    : { driftProbe: options.driftProbe }),
  readJsonBody,
  now: options.now ?? Date.now,
  homeDir: options.homeDir ?? homedir,
  streamCheck:
    options.streamCheck ??
    createStreamChecker(
      options.env ?? process.env,
      options.preflightDeps ?? {},
    ),
});

const listen = (server: Server, port: number): Promise<void> =>
  new Promise((resolveListen, rejectListen) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      rejectListen(
        error.code === "EADDRINUSE"
          ? new Error(
              `port ${String(port)} is already in use — pick another with --port`,
            )
          : error,
      );
    });
    server.listen(port, LOOPBACK_HOST, () => resolveListen());
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolveClose, rejectClose) => {
    // Stop accepting first, then drop the connections that are still open:
    // the other order leaves a window where a new socket is accepted and
    // then killed by the teardown.
    server.close((error) => {
      if (error !== undefined) {
        rejectClose(error);
        return;
      }
      resolveClose();
    });
    server.closeAllConnections();
  });

export const createUiServer = async (
  options: UiServerOptions,
): Promise<UiServerHandle> => {
  const gateState = { port: options.port ?? DEFAULT_UI_PORT };
  // Token-mode browser handoff: one random session secret per server
  // instance (memory only — a restart invalidates every issued cookie).
  const session = createUiSession(options.token);
  const ctx = toRouteContext(options);
  const server = createServer((req, res) => {
    handleGatedRequest(
      ctx,
      options.staticDir,
      gateOptions(gateState.port, options.token, session),
      req,
      res,
    );
  });
  await listen(server, gateState.port);
  const bound = server.address() as AddressInfo;
  gateState.port = bound.port;
  const url = `http://${LOOPBACK_HOST}:${String(bound.port)}/`;
  return {
    url,
    port: bound.port,
    close: () => closeServer(server),
  };
};
