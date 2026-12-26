import { describe, expect, it } from "vitest";

import { createUiSession, gateUiRequest } from "./security.js";

const FOREIGN_HOST = "evil.com";

type UiSession = NonNullable<ReturnType<typeof createUiSession>>;

const PORT = 4321;

const TOKEN = "s3cret-ui-token";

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

const mutationRequest = (headers: Readonly<Record<string, string>>): FakeRequest => ({
  method: "POST",
  url: "/api/scans",
  headers: { host: `127.0.0.1:${String(PORT)}`, ...headers },
});

const mintUiSession = (): UiSession => {
  const session = createUiSession(TOKEN);
  if (session === undefined) {
    throw new Error("createUiSession must mint a session for a token");
  }
  return session;
};

describe("gateUiRequest — Host allowlist", () => {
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
});

describe("gateUiRequest — Origin", () => {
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

  it("rejects any other Origin including null and port-mismatch", () => {
    [
      `http://${FOREIGN_HOST}`,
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

  it("reads the path as the router does", () => {
    const at = (url: string, headers: Readonly<Record<string, string>> = {}): FakeRequest => ({
      ...streams("", headers),
      url,
    });
    ["/api/streams/?check=1", "/api//streams?check=1", "/api/%73treams?check=1"].forEach((url) => {
      expect(gate(at(url))).toMatchObject({ status: 403 });
      expect(gate(at(url, { "x-codescan-request": "1" }))).toBeUndefined();
    });
    // Other routes, and paths the router refuses, stay out of this rule.
    ["/api/health?check=1", "/api/streams/x?check=1", "/api/%E0%A4%A?check=1"].forEach((url) => {
      expect(gate(at(url))).toBeUndefined();
    });
  });
});

describe("gateUiRequest — mutation headers", () => {
  it("requires Content-Type: application/json and X-Codescan-Request: 1", () => {
    expect(
      gate(
        mutationRequest({
          "content-type": "application/json",
          "x-codescan-request": "1",
        }),
      ),
    ).toBeUndefined();
    expect(
      gate(
        mutationRequest({
          "content-type": "application/json; charset=utf-8",
          "x-codescan-request": "1",
        }),
      ),
    ).toBeUndefined();
  });
});

describe("gateUiRequest — mutation header rejection", () => {
  it("rejects POST without the custom header or with a form content type", () => {
    expect(gate(mutationRequest({ "content-type": "application/json" }))).toMatchObject({
      status: 403,
    });
    expect(gate(mutationRequest({ "x-codescan-request": "1" }))).toMatchObject({
      status: 403,
    });
    expect(
      gate(
        mutationRequest({
          "content-type": "application/x-www-form-urlencoded",
          "x-codescan-request": "1",
        }),
      ),
    ).toMatchObject({ status: 403 });
    expect(
      gate(
        mutationRequest({
          "content-type": "application/json",
          "x-codescan-request": "true",
        }),
      ),
    ).toMatchObject({ status: 403 });
  });
});

describe("gateUiRequest — UI token", () => {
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
});

describe("gateUiRequest — UI token transport", () => {
  it("accepts the token via header, bearer or ?token= (EventSource cannot set headers)", () => {
    expect(gate(okGet({ "x-codescan-token": TOKEN }), TOKEN)).toBeUndefined();
    expect(gate(okGet({ authorization: `Bearer ${TOKEN}` }), TOKEN)).toBeUndefined();
    expect(gate({ ...okGet(), url: `/?token=${TOKEN}` }, TOKEN)).toBeUndefined();
  });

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
});

describe("gateUiRequest — session cookie", () => {
  const session = mintUiSession();
  const sessionCookie = { cookie: `codescan-ui-${String(PORT)}=${session.secret}` };

  it("accepts the per-server session cookie on any path", () => {
    expect(gateWith(okGet(sessionCookie), { token: TOKEN, session })).toBeUndefined();
    expect(
      gateWith({ ...okGet(sessionCookie), url: "/api/health" }, { token: TOKEN, session }),
    ).toBeUndefined();
  });

  it("rejects a wrong, empty or foreign-instance cookie value", () => {
    [
      `codescan-ui-${String(PORT)}=wrong`,
      `codescan-ui-${String(PORT)}=`,
      `xcodescan-ui-${String(PORT)}=${session.secret}`,
      `codescan-ui-${String(PORT)}=${mintUiSession().secret}`,
    ].forEach((cookie) => {
      {
        expect(gateWith(okGet({ cookie }), { token: TOKEN, session })).toMatchObject({
          status: 403,
        });
      }
    });
  });
});

describe("gateUiRequest — session cookie binding", () => {
  const session = mintUiSession();

  it("names the cookie after the bound port — another port's cookie is ignored", () => {
    expect(
      gateWith(okGet({ cookie: `codescan-ui-${String(PORT + 1)}=${session.secret}` }), {
        token: TOKEN,
        session,
      }),
    ).toMatchObject({ status: 403 });
  });

  it("picks the cookie out of a multi-cookie header", () => {
    expect(
      gateWith(okGet({ cookie: `a=1; codescan-ui-${String(PORT)}=${session.secret}; b=2` }), {
        token: TOKEN,
        session,
      }),
    ).toBeUndefined();
  });
});

describe("gateUiRequest — session cookie and presented token", () => {
  const session = mintUiSession();
  const sessionCookie = { cookie: `codescan-ui-${String(PORT)}=${session.secret}` };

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
});

describe("gateUiRequest — session cookie mutations", () => {
  const session = mintUiSession();
  const sessionCookie = { cookie: `codescan-ui-${String(PORT)}=${session.secret}` };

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
});
