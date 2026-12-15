import { describe, expect, it } from "vitest";

import { createUiSession, gateUiRequest } from "./security.js";

type UiSession = NonNullable<ReturnType<typeof createUiSession>>;

const PORT = 4321;

interface FakeRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers: Readonly<Record<string, string>>;
}

const gate = (req: FakeRequest, token?: string) =>
  gateUiRequest(req, { port: PORT, ...(token === undefined ? {} : { token }) });

const gateWith = (req: FakeRequest, options: { token: string; session: UiSession }) =>
  gateUiRequest(req, {
    port: PORT,
    token: options.token,
    session: options.session,
  });

const okGet = (headers: Readonly<Record<string, string>> = {}): FakeRequest => ({
  method: "GET",
  url: "/",
  headers: { host: `127.0.0.1:${String(PORT)}`, ...headers },
});

describe("gateUiRequest — Host allowlist", () => {
  caseStep0001();
  caseStep0002();
});

describe("gateUiRequest — Origin", () => {
  caseStep0003();
  caseStep0004();
});

describe("gateUiRequest — methods", () => {
  it("allows GET, HEAD and POST; rejects everything else before routing", () => {
    ["OPTIONS", "PUT", "DELETE", "PATCH", "TRACE"].forEach((method) => {
      {
        expect(gate({ ...okGet(), method })).toMatchObject({ status: 403 });
      }
    });
    expect(gate(okGet())).toBeUndefined();
    expect(gate({ ...okGet(), method: "HEAD" })).toBeUndefined();
    expect(
      gate({
        ...okGet({
          "content-type": "application/json",
          "x-codescan-request": "1",
        }),
        method: "POST",
      }),
    ).toBeUndefined();
  });
});

describe("gateUiRequest — probing read", () => {
  const streams = (query: string, headers: Readonly<Record<string, string>> = {}): FakeRequest => ({
    method: "GET",
    url: `/api/streams${query}`,
    headers: { host: `127.0.0.1:${String(PORT)}`, ...headers },
  });

  it("denies check=1 without X-Codescan-Request: 1, with or without fresh", () => {
    expect(gate(streams("?check=1"))).toMatchObject({ status: 403 });
    expect(gate(streams("?check=1&fresh=1"))).toMatchObject({ status: 403 });
  });

  it("allows check=1 with the header and the static catalog without it", () => {
    expect(gate(streams("?check=1&fresh=1", { "x-codescan-request": "1" }))).toBeUndefined();
    expect(gate(streams(""))).toBeUndefined();
  });
});

describe("gateUiRequest — mutation headers", () => {
  const post = (headers: Readonly<Record<string, string>>): FakeRequest => ({
    method: "POST",
    url: "/api/scans",
    headers: { host: `127.0.0.1:${String(PORT)}`, ...headers },
  });

  it("requires Content-Type: application/json and X-Codescan-Request: 1", () => {
    splitStep0001(post);
  });

  it("rejects POST without the custom header or with a form content type", () => {
    expect(gate(post({ "content-type": "application/json" }))).toMatchObject({
      status: 403,
    });
    expect(gate(post({ "x-codescan-request": "1" }))).toMatchObject({
      status: 403,
    });
    splitStep0003(post);
  });
});

describe("gateUiRequest — UI token", () => {
  const TOKEN = "s3cret-ui-token";
  caseStep0006(TOKEN);
  caseStep0007(TOKEN);
});

describe("gateUiRequest — session cookie", () => {
  const TOKEN = "s3cret-ui-token";
  const mint = (): UiSession => {
    const session = createUiSession(TOKEN);
    if (session === undefined) {
      throw new Error("createUiSession must mint a session for a token");
    }
    return session;
  };
  const session = mint();
  const sessionCookie = { cookie: `codescan-ui-${String(PORT)}=${session.secret}` };

  it("accepts the per-server session cookie on any path", () => {
    expect(gateWith(okGet(sessionCookie), { token: TOKEN, session })).toBeUndefined();
    expect(
      gateWith({ ...okGet(sessionCookie), url: "/api/health" }, { token: TOKEN, session }),
    ).toBeUndefined();
  });

  splitStep0007({ session, mint, TOKEN, sessionCookie });
});

function caseStep0006(TOKEN: "s3cret-ui-token"): void {
  it("is inactive when no token is configured", () => {
    expect(gate(okGet())).toBeUndefined();
  });
  it("rejects requests without or with a wrong token when configured", () => {
    expect(gate(okGet(), TOKEN)).toMatchObject({ status: 403 });
    expect(gate(okGet({ "x-codescan-token": "wrong" }), TOKEN)).toMatchObject({
      status: 403,
    });
    expect(gate({ ...okGet(), url: "/?token=wrong" }, TOKEN)).toMatchObject({
      status: 403,
    });
  });
  it("accepts the token via header, bearer or ?token= (EventSource cannot set headers)", () => {
    expect(gate(okGet({ "x-codescan-token": TOKEN }), TOKEN)).toBeUndefined();
    expect(gate(okGet({ authorization: `Bearer ${TOKEN}` }), TOKEN)).toBeUndefined();
    expect(gate({ ...okGet(), url: `/?token=${TOKEN}` }, TOKEN)).toBeUndefined();
  });
}

function caseStep0007(TOKEN: "s3cret-ui-token"): void {
  it("applies the token check to mutations too", () => {
    expect(
      gate(
        {
          method: "POST",
          url: "/api/scans",
          headers: {
            host: `127.0.0.1:${String(PORT)}`,
            "content-type": "application/json",
            "x-codescan-request": "1",
          },
        },
        TOKEN,
      ),
    ).toMatchObject({ status: 403 });
  });
}

function caseStep0003(): void {
  it("accepts an Origin that matches its Host header", () => {
    expect(gate(okGet({ origin: `http://127.0.0.1:${String(PORT)}` }))).toBeUndefined();
    expect(
      gate(
        okGet({
          host: `localhost:${String(PORT)}`,
          origin: `http://localhost:${String(PORT)}`,
        }),
      ),
    ).toBeUndefined();
  });
  it("accepts a missing Origin (curl / same-origin GET)", () => {
    expect(gate(okGet())).toBeUndefined();
  });
}

function caseStep0004(): void {
  it("rejects any other Origin including null and port-mismatch", () => {
    [
      "http://evil.com",
      "null",
      `http://127.0.0.1:${String(PORT + 1)}`,
      `https://127.0.0.1:${String(PORT)}`,
      `http://127.0.0.1:${String(PORT)}/extra`,
    ].forEach((origin) => {
      {
        expect(gate(okGet({ origin }))).toMatchObject({ status: 403 });
      }
    });
  });
}

function caseStep0001(): void {
  it("accepts loopback hosts with the bound port or no port", () => {
    expect(gate(okGet())).toBeUndefined();
    expect(gate(okGet({ host: `localhost:${String(PORT)}` }))).toBeUndefined();
    expect(gate(okGet({ host: "localhost" }))).toBeUndefined();
    expect(gate(okGet({ host: "127.0.0.1" }))).toBeUndefined();
  });
  it("rejects a missing Host header", () => {
    const denied = gate({ method: "GET", url: "/", headers: {} });
    expect(denied).toMatchObject({ status: 403 });
  });
}

function caseStep0002(): void {
  it("rejects foreign, wrong-port and IPv6 hosts", () => {
    [
      "evil.com",
      `localhost:${String(PORT + 1)}`,
      `127.0.0.1:${String(PORT + 1)}`,
      `[::1]:${String(PORT)}`,
      "localhost.evil.com",
      `localhost:${String(PORT)}:extra`,
      "127.0.0.1.evil.com",
    ].forEach((host) => {
      {
        expect(gate(okGet({ host }))).toMatchObject({ status: 403 });
      }
    });
  });
}

function splitStep0001(post: (headers: Readonly<Record<string, string>>) => FakeRequest): void {
  expect(
    gate(
      post({
        "content-type": "application/json",
        "x-codescan-request": "1",
      }),
    ),
  ).toBeUndefined();
  expect(
    gate(
      post({
        "content-type": "application/json; charset=utf-8",
        "x-codescan-request": "1",
      }),
    ),
  ).toBeUndefined();
}

function splitStep0002(
  sessionCookie: { cookie: string },
  TOKEN: "s3cret-ui-token",
  session: UiSession,
): void {
  it("still requires the mutation headers for cookie-authenticated POST", () => {
    const post = (headers: Readonly<Record<string, string>>): FakeRequest => ({
      method: "POST",
      url: "/api/scans",
      headers: { host: `127.0.0.1:${String(PORT)}`, ...sessionCookie, ...headers },
    });
    expect(
      gateWith(post({ "content-type": "application/json" }), {
        token: TOKEN,
        session,
      }),
    ).toMatchObject({ status: 403 });
    expect(
      gateWith(
        post({
          "content-type": "application/json",
          "x-codescan-request": "1",
        }),
        { token: TOKEN, session },
      ),
    ).toBeUndefined();
  });
}

function splitStep0003(post: (headers: Readonly<Record<string, string>>) => FakeRequest): void {
  expect(
    gate(
      post({
        "content-type": "application/x-www-form-urlencoded",
        "x-codescan-request": "1",
      }),
    ),
  ).toMatchObject({ status: 403 });
  expect(
    gate(
      post({
        "content-type": "application/json",
        "x-codescan-request": "true",
      }),
    ),
  ).toMatchObject({ status: 403 });
}

function splitStep0004(
  sessionCookie: { cookie: string },
  TOKEN: "s3cret-ui-token",
  session: UiSession,
): void {
  it("a presented wrong token fails even when the cookie is valid", () => {
    expect(
      gateWith(okGet({ ...sessionCookie, "x-codescan-token": "wrong" }), {
        token: TOKEN,
        session,
      }),
    ).toMatchObject({ status: 403 });
    expect(
      gateWith({ ...okGet(sessionCookie), url: "/?token=wrong" }, { token: TOKEN, session }),
    ).toMatchObject({ status: 403 });
  });
  splitStep0002(sessionCookie, TOKEN, session);
}

function splitStep0005(
  session: UiSession,
  TOKEN: "s3cret-ui-token",
  sessionCookie: { cookie: string },
): void {
  it("picks the cookie out of a multi-cookie header", () => {
    expect(
      gateWith(okGet({ cookie: `a=1; codescan-ui-${String(PORT)}=${session.secret}; b=2` }), {
        token: TOKEN,
        session,
      }),
    ).toBeUndefined();
  });
  splitStep0004(sessionCookie, TOKEN, session);
}

function splitStep0006(
  session: UiSession,
  TOKEN: "s3cret-ui-token",
  sessionCookie: { cookie: string },
): void {
  it("names the cookie after the bound port — another port's cookie is ignored", () => {
    expect(
      gateWith(okGet({ cookie: `codescan-ui-${String(PORT + 1)}=${session.secret}` }), {
        token: TOKEN,
        session,
      }),
    ).toMatchObject({ status: 403 });
  });
  splitStep0005(session, TOKEN, sessionCookie);
}

interface SplitStep0007Context {
  readonly session: UiSession;
  readonly mint: () => UiSession;
  readonly TOKEN: "s3cret-ui-token";
  readonly sessionCookie: { cookie: string };
}
function splitStep0007(splitContext: SplitStep0007Context): void {
  const { session, mint, TOKEN, sessionCookie } = splitContext;
  it("rejects a wrong, empty or foreign-instance cookie value", () => {
    [
      `codescan-ui-${String(PORT)}=wrong`,
      `codescan-ui-${String(PORT)}=`,
      `xcodescan-ui-${String(PORT)}=${session.secret}`,
      `codescan-ui-${String(PORT)}=${mint().secret}`,
    ].forEach((cookie) => {
      {
        expect(gateWith(okGet({ cookie }), { token: TOKEN, session })).toMatchObject({
          status: 403,
        });
      }
    });
  });
  splitStep0006(session, TOKEN, sessionCookie);
}
