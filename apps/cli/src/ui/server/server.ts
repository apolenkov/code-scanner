// `code-scanner ui` server: loopback node:http composition —
// security gate (security.ts) → /api/* dispatch with SSE progress →
// dashboard static dist (static.ts). No framework, no CORS, loopback only.
//
// Reads come from the injected UiReadStore port (dto.ts); writes go to the
// injected RunManager (absent → 503 run-manager-unavailable).

import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";

import type { PreflightDeps } from "../../preflight/preflight.js";
import { createStateCell } from "../../state/state-cell.js";
import type { ContextBlobReader } from "../context/context.js";
import type { DriftProbe, UiReadStore } from "../contract/dto.js";
import { isUiApiError } from "../requests/api.js";
import { readJsonBody } from "../requests/request-body.js";
import type { UiRouteContext } from "../routes/routes.js";
import { dispatchUiApi } from "../routes/routes.js";
import type { RunManager } from "../run-manager/run-operations.js";
import {
  createUiSession,
  gateUiRequest,
  sendUiError,
  sendUiSessionBootstrap,
  sendUiUnauthorizedPage,
  wantsHtml,
} from "../session/security.js";
import { uiScanProgress } from "../sse/sse.js";
import { serveUiStatic } from "../static.js";
import type { StreamChecker } from "../stream-check/stream-check.js";
import { createStreamChecker } from "../stream-check/stream-check.js";

export const DEFAULT_UI_PORT = 7070;

const LOOPBACK_HOST = "127.0.0.1";
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_INTERNAL = 500;

/** Grace for the client to read a 413 before the socket is dropped. */
const OVERSIZE_LINGER_MS = 500;

export interface UiServerOptions {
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

export interface UiServerHandle {
  readonly url: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

const sendError = (res: ServerResponse, error: unknown): void => {
  if (isUiApiError(error)) {
    sendUiError(res, error.status, {
      code: error.code,
      message: error.message,
      details: error.details,
    });
    return;
  }
  sendUiError(res, HTTP_INTERNAL, { code: "internal", message: "internal error" });
};

interface RequestInput {
  readonly ctx: UiRouteContext;
  readonly staticDir: string;
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
}

const handleRequest = async ({ ctx, staticDir, req, res }: RequestInput): Promise<void> => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    await dispatchUiApi({ ctx, req, res, url, progress: uiScanProgress });
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    await serveUiStatic(req, res, staticDir);
    return;
  }
  sendUiError(res, HTTP_METHOD_NOT_ALLOWED, {
    code: "method-not-allowed",
    message: "method not allowed",
  });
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

interface GatedRequestInput extends RequestInput {
  readonly options: UiGateOptions;
}

const handleRequestFailure = (req: IncomingMessage, res: ServerResponse, error: unknown): void => {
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
};

const handleGatedRequest = ({ ctx, staticDir, options, req, res }: GatedRequestInput): void => {
  const denied = gateUiRequest(req, options);
  if (denied !== undefined) {
    if (denied.code === "unauthorized" && wantsHtml(req)) {
      sendUiUnauthorizedPage(req, res);
      return;
    }
    sendUiError(res, denied.status, { code: denied.code, message: denied.message });
    return;
  }
  if (sendUiSessionBootstrap(req, res, options)) {
    return;
  }
  handleRequest({ ctx, staticDir, req, res }).catch((error: unknown) => {
    handleRequestFailure(req, res, error);
  });
};

const toRouteContext = (options: UiServerOptions): UiRouteContext => ({
  store: options.store,
  // The context endpoint serves file lines: closed without a token.
  contextEnabled: options.token !== undefined && options.token !== "",
  ...(options.readContextBlob === undefined ? {} : { readContextBlob: options.readContextBlob }),
  ...(options.runManager === undefined ? {} : { runManager: options.runManager }),
  ...(options.driftProbe === undefined ? {} : { driftProbe: options.driftProbe }),
  readJsonBody,
  now: options.now ?? Date.now,
  homeDir: options.homeDir ?? homedir,
  streamCheck:
    options.streamCheck ??
    createStreamChecker(options.env ?? process.env, options.preflightDeps ?? {}),
});

const listen = (server: Server, port: number): Promise<void> =>
  new Promise((resolveListen, rejectListen) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      rejectListen(
        error.code === "EADDRINUSE"
          ? new Error(`port ${String(port)} is already in use — pick another with --port`)
          : error,
      );
    });
    server.listen(port, LOOPBACK_HOST, () => {
      resolveListen();
    });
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

export const createUiServer = async (options: UiServerOptions): Promise<UiServerHandle> => {
  const portState = createStateCell(options.port ?? DEFAULT_UI_PORT);
  // Token-mode browser handoff: one random session secret per server
  // instance (memory only — a restart invalidates every issued cookie).
  const session = createUiSession(options.token);
  const ctx = toRouteContext(options);
  const server = createServer((req, res) => {
    handleGatedRequest({
      ctx,
      staticDir: options.staticDir,
      options: gateOptions(portState.get(), options.token, session),
      req,
      res,
    });
  });
  await listen(server, portState.get());
  const bound = server.address() as AddressInfo;
  portState.set(bound.port);
  const url = `http://${LOOPBACK_HOST}:${String(bound.port)}/`;
  return {
    url,
    port: bound.port,
    close: () => closeServer(server),
  };
};
