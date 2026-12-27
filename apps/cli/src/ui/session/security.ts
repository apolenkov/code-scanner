// HTTP security gate for `code-scanner ui`: the dashboard
// surfaces masked findings and can start scans, so the loopback server
// must refuse browser-reachable cross-site requests before any handler
// runs. Order is fixed — Host allowlist, exact Origin match, method
// allowlist, optional UI token, mutation headers for POST — and every
// denial is a 403 with zero side effects and no CORS headers.
//
// Token mode hands off to the browser through an ephemeral session:
// `GET /?token=<T>` on the dashboard root (and only there) issues a
// host-only `HttpOnly; SameSite=Strict; Path=/` cookie holding a random
// per-process secret, then 303s to `/` without the token. Assets, /api
// and EventSource authenticate with that cookie — the token never
// reaches HTML, JS, redirects or logs. The secret lives in memory only:
// a restart invalidates every issued cookie, and each server instance
// mints a different one. Programmatic clients keep the header, Bearer
// and `?token=` forms unchanged.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { pathSegments } from "../requests/api-path.js";

/** CSP emitted on dashboard HTML/static — no inline script, no framing. */
export const UI_CSP =
  "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:";

/** Custom header carrying the UI token (Authorization: Bearer also works,
 * as does `?token=` for EventSource, which cannot set headers). */
const UI_TOKEN_HEADER = "x-codescan-token";
/** Custom header required on every mutation — a cross-site form cannot
 * set it without a CORS preflight, which this server never grants. */
const UI_MUTATION_HEADER = "x-codescan-request";
/** Session cookie minted by the token bootstrap — no Domain attribute, so
 * the browser scopes it to the host (any port); the bound port in the name
 * keeps servers on 127.0.0.1 from overwriting each other's cookie. */
const sessionCookieName = (port: number): string => `codescan-ui-${String(port)}`;

const ALLOWED_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "POST"]);
const ALLOWED_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);
const JSON_MEDIA_TYPE = "application/json";
const BEARER_PREFIX = "Bearer ";
const TOKEN_QUERY_PARAM = "token";
const SESSION_SECRET_BYTES = 32;
const HTTP_FORBIDDEN = 403;
const HTTP_SEE_OTHER = 303;

interface GateDeny {
  readonly status: typeof HTTP_FORBIDDEN;
  readonly code: "forbidden" | "unauthorized";
  readonly message: string;
}

/** Per-process browser session credential — exists only while token
 * mode is on, never persisted, never derived from the token. */
interface UiSession {
  readonly secret: string;
}

interface UiGateOptions {
  /** The port the server actually bound — the only port a Host header
   * may carry (besides none at all). */
  readonly port: number;
  /** Optional shared-secret gate; undefined disables the check. */
  readonly token?: string;
  /** Session credential accepted via `UI_SESSION_COOKIE`; the server
   * mints one per instance when token mode is enabled. */
  readonly session?: UiSession;
}

/** Mints the ephemeral session secret for a token-mode server;
 * undefined when token mode is off (the cookie then means nothing). */
export const createUiSession = (token: string | undefined): UiSession | undefined =>
  token === undefined || token === ""
    ? undefined
    : { secret: randomBytes(SESSION_SECRET_BYTES).toString("base64url") };

/** Minimal request surface the gate needs — IncomingMessage satisfies it. */
type GateRequest = Pick<IncomingMessage, "headers" | "method" | "url">;

const deny = (code: GateDeny["code"], message: string): GateDeny => ({
  status: HTTP_FORBIDDEN,
  code,
  message,
});

const oneHeader = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === "string" ? value : value?.[0];

/** `localhost`/`127.0.0.1`, optionally with the bound port. Anything
 * else — other names, other ports, IPv6 forms, userinfo-shaped hosts —
 * is a foreign Host header and fails closed. */
const hostAllowed = (host: string | undefined, port: number): boolean => {
  if (host === undefined) {
    return false;
  }
  const [name, portPart, extra] = host.toLowerCase().split(":");
  if (extra !== undefined || name === undefined) {
    return false;
  }
  if (!ALLOWED_HOSTNAMES.has(name)) {
    return false;
  }
  return portPart === undefined || portPart === String(port);
};

const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Constant-time compare over digests — length does not leak. */
const tokenMatches = (presented: string, expected: string): boolean =>
  timingSafeEqual(sha256(presented), sha256(expected));

const parseUrl = (url: string | undefined): URL | undefined => {
  try {
    return new URL(url ?? "/", "http://localhost");
  } catch {
    return undefined;
  }
};

const tokenFromQuery = (url: string | undefined): string | undefined =>
  parseUrl(url)?.searchParams.get(TOKEN_QUERY_PARAM) ?? undefined;

const presentedToken = (req: GateRequest): string | undefined => {
  const auth = oneHeader(req.headers.authorization);
  const bearer = auth?.startsWith(BEARER_PREFIX) ? auth.slice(BEARER_PREFIX.length) : undefined;
  return bearer ?? oneHeader(req.headers[UI_TOKEN_HEADER]) ?? tokenFromQuery(req.url);
};

/** Exact-name `name=value` lookup in the Cookie header; undefined when
 * the header or the pair is absent. First occurrence wins. */
const cookieValue = (req: GateRequest, name: string): string | undefined => {
  const header = oneHeader(req.headers.cookie);
  if (header === undefined) {
    return undefined;
  }
  const match = header
    .split(";")
    .map((part) => {
      const eq = part.indexOf("=");
      return eq > 0
        ? { name: part.slice(0, eq).trim(), value: part.slice(eq + 1).trim() }
        : undefined;
    })
    .find((pair) => pair?.name === name);
  return match?.value;
};

/** Token mode authenticates a request by exactly one credential: a
 * presented token (Bearer/header/query) must match — a wrong one fails
 * even alongside a valid cookie — and only when no token is presented
 * does the session cookie stand in. */
const authenticated = (req: GateRequest, options: UiGateOptions): boolean => {
  const expected = options.token;
  if (expected === undefined || expected === "") {
    return true;
  }
  const presented = presentedToken(req);
  if (presented !== undefined) {
    return tokenMatches(presented, expected);
  }
  const cookie = cookieValue(req, sessionCookieName(options.port));
  return (
    options.session !== undefined &&
    cookie !== undefined &&
    tokenMatches(cookie, options.session.secret)
  );
};

/** `GET /api/streams?check=1` — the only read that probes live services.
 * The path is parsed by the router's own function, never compared as text. */
const isProbingRead = (url: string | undefined): boolean => {
  try {
    const parsed = new URL(url ?? "/", "http://localhost");
    return (
      pathSegments(parsed).join("/") === "api/streams" && parsed.searchParams.get("check") === "1"
    );
  } catch {
    // Unparsable target or segment: the router rejects it, nothing is probed.
    return false;
  }
};

const isJsonContentType = (value: string | undefined): boolean =>
  value?.split(";")[0]?.trim().toLowerCase() === JSON_MEDIA_TYPE;

/**
 * Returns undefined when the request may proceed, or the 403 to send.
 * Runs entirely on request headers — the body is never read for a denied
 * request, so a foreign POST produces zero side effects.
 */
const hostDenial = (req: GateRequest, options: UiGateOptions): GateDeny | undefined => {
  const host = oneHeader(req.headers.host);
  return hostAllowed(host, options.port)
    ? undefined
    : deny("forbidden", "host header is not a loopback host");
};

const originDenial = (req: GateRequest): GateDeny | undefined => {
  const host = oneHeader(req.headers.host);
  const origin = oneHeader(req.headers.origin);
  // Byte-exact match against the raw Host value (port included): a cross-
  // origin browser request always carries Origin and never matches.
  return origin === undefined || origin === `http://${host ?? ""}`
    ? undefined
    : deny("forbidden", "origin does not match the host");
};

const methodDenial = (req: GateRequest): GateDeny | undefined =>
  ALLOWED_METHODS.has(req.method ?? "")
    ? undefined
    : deny("forbidden", "method is not part of the API");

const authDenial = (req: GateRequest, options: UiGateOptions): GateDeny | undefined =>
  authenticated(req, options) ? undefined : deny("unauthorized", "missing or invalid UI token");

const contentTypeDenial = (req: GateRequest): GateDeny | undefined => {
  if (req.method !== "POST") return undefined;
  return isJsonContentType(oneHeader(req.headers["content-type"]))
    ? undefined
    : deny("forbidden", "mutations require Content-Type: application/json");
};

const markerDenial = (req: GateRequest): GateDeny | undefined => {
  if (req.method !== "POST" && !isProbingRead(req.url)) return undefined;
  return oneHeader(req.headers[UI_MUTATION_HEADER]) === "1"
    ? undefined
    : deny("forbidden", "this request requires X-Codescan-Request: 1");
};

/**
 * Returns undefined when the request may proceed, or the 403 to send.
 * Runs entirely on request headers — the body is never read for a denied
 * request, so a foreign POST produces zero side effects.
 */
export const gateUiRequest = (req: GateRequest, options: UiGateOptions): GateDeny | undefined => {
  const beforeAuth = hostDenial(req, options) ?? originDenial(req) ?? methodDenial(req);
  if (beforeAuth !== undefined) return beforeAuth;
  return authDenial(req, options) ?? contentTypeDenial(req) ?? markerDenial(req);
};

/**
 * Browser handoff for token mode — call only after the gate passed.
 * When the request is `GET /` carrying a valid `?token=`, sets the
 * session cookie and 303s to `/` with every other query param kept and
 * the token removed; returns true. Any other request returns false and
 * the caller proceeds to routing. The redirect response is `no-store`
 * and `no-referrer` so the token URL never reaches caches or Referer.
 */
export const sendUiSessionBootstrap = (
  req: GateRequest,
  res: ServerResponse,
  options: Pick<UiGateOptions, "port" | "token" | "session">,
): boolean => {
  const { token, session } = options;
  if (token === undefined || token === "" || session === undefined || req.method !== "GET") {
    return false;
  }
  const url = parseUrl(req.url);
  if (url?.pathname !== "/") {
    return false;
  }
  const queryToken = url.searchParams.get(TOKEN_QUERY_PARAM);
  if (queryToken === null || !tokenMatches(queryToken, token)) {
    return false;
  }
  url.searchParams.delete(TOKEN_QUERY_PARAM);
  const rest = url.searchParams.toString();
  res.writeHead(HTTP_SEE_OTHER, {
    location: rest === "" ? "/" : `/?${rest}`,
    "set-cookie": `${sessionCookieName(options.port)}=${session.secret}; HttpOnly; SameSite=Strict; Path=/`,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  res.end();
  return true;
};

/** The only error shape the UI server emits — `{error:{code,message,
 * details?}}` (frozen API surface). `details` is produced by callers and
 * must carry only safe fields (names, ids — never values or paths). */
interface UiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

/** `application/json` response. `headOnly` sends headers without a body
 * (HEAD). No caching directives are set here — callers add them. */
export const sendUiJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(body));
};

/** Sends the shared error envelope. */
export interface UiErrorInput {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

export const sendUiError = (res: ServerResponse, status: number, input: UiErrorInput): void => {
  sendUiJson(res, status, {
    error: {
      code: input.code,
      message: input.message,
      ...(input.details === undefined ? {} : { details: input.details }),
    },
  } satisfies UiErrorBody);
};

const UNAUTHORIZED_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Open the link from the terminal</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:12vh auto;padding:0 1rem}code{font-family:ui-monospace,monospace}</style></head>
<body><main><h1>Open the link from the terminal</h1>
<p>This dashboard needs a private access link. Copy the full address that <code>code-scanner ui</code> printed in the terminal and open it in this browser.</p>
<p>If you restarted the server, use the new link it printed &mdash; old links stop working.</p></main></body></html>
`;

/** True for a browser page navigation (not fetch/XHR/EventSource). */
export const wantsHtml = (req: GateRequest): boolean =>
  (oneHeader(req.headers.accept) ?? "").includes("text/html");

/** Actionable 403 page for a navigation request without a valid token. */
export const sendUiUnauthorizedPage = (req: GateRequest, res: ServerResponse): void => {
  res.writeHead(HTTP_FORBIDDEN, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": UI_CSP,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : UNAUTHORIZED_PAGE);
};
