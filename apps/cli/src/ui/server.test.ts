import { afterEach, describe, expect, it } from "vitest";

import { scanInput } from "../test-utils/ui-fixtures.js";
import {
  cleanupFixtures,
  errorCode,
  fakeManager,
  INDEX_HTML,
  MUTATION_HEADERS,
  raw,
  type RawResponse,
  serve,
  SSE_HEADERS,
  storeWith,
} from "../test-utils/ui-server.fixture.js";
import { uiReadStoreFrom } from "./read.js";

// ── token-mode browser handoff (cookie session) ──

const sessionCookieOf = (res: RawResponse): string => {
  const header = res.headers["set-cookie"];
  const line = (Array.isArray(header) ? header[0] : header) ?? "";
  return line.split(";")[0] ?? "";
};

afterEach(cleanupFixtures);

// ── security gate through a real socket ──

describe("security gate over HTTP", () => {
  it("rejects foreign Host, wrong port and missing Host before any handler", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    expect((await raw(port, { headers: { host: "evil.com" } })).status).toBe(
      403,
    );
    expect(
      (await raw(port, { headers: { host: `127.0.0.1:${port + 1}` } })).status,
    ).toBe(403);
    const denied = await raw(port, { headers: { host: "evil.com" } });
    expect(errorCode(denied)).toBe("forbidden");
    // No CORS headers anywhere — the server never grants cross-origin.
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects OPTIONS and unknown methods with zero side effects", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    for (const method of ["OPTIONS", "PUT", "DELETE"]) {
      const res = await raw(port, { method, path: "/api/scans" });
      expect(res.status).toBe(403);
      expect(res.headers["access-control-allow-methods"]).toBeUndefined();
    }
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("enforces Origin byte-equality with Host", async () => {
    const { port } = await serve();
    expect(
      (
        await raw(port, {
          headers: { host: `127.0.0.1:${port}`, origin: "http://evil.com" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(port, {
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
          },
        })
      ).status,
    ).toBe(200);
  });

  it("blocks mutations without the mutation headers, before the handler", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const noCt = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { "x-codescan-request": "1" },
      body: "{}",
    });
    expect(noCt.status).toBe(403);
    const noCustom = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(noCustom.status).toBe(403);
    const form = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-codescan-request": "1",
      },
      body: "a=b",
    });
    expect(form.status).toBe(403);
    expect(manager.start).not.toHaveBeenCalled();
  });

  it("answers a browser navigation without a token with a helpful HTML page", async () => {
    const { port } = await serve({ token: "tok-1" });
    const page = await raw(port, {
      path: "/",
      headers: { accept: "text/html,application/xhtml+xml" },
    });
    expect(page.status).toBe(403);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["content-security-policy"]).toContain("default-src");
    expect(page.body).toContain("code-scanner ui");
    expect(page.body).not.toContain("<script");
    expect(page.body).not.toContain("tok-1");
    const api = await raw(port, {
      path: "/api/health",
      headers: { accept: "application/json" },
    });
    expect(api.headers["content-type"]).toContain("application/json");
  });

  it("enforces the optional UI token on api and static alike", async () => {
    const { port } = await serve({ token: "tok-1" });
    expect((await raw(port, { path: "/api/health" })).status).toBe(403);
    expect((await raw(port, { path: "/" })).status).toBe(403);
    expect((await raw(port, { path: "/api/health?token=tok-1" })).status).toBe(
      200,
    );
    expect(
      (
        await raw(port, {
          path: "/api/health",
          headers: { "x-codescan-token": "tok-1" },
        })
      ).status,
    ).toBe(200);
  });
});

describe("token-mode browser handoff", () => {
  const TOKEN = "tok-secret";

  it("bootstraps a session cookie via 303; cookie then serves assets, api and SSE", async () => {
    const store = uiReadStoreFrom(
      storeWith((s) => {
        s.openScan(scanInput());
        s.finishScan("scan-1", "stopped-deadline", null, 2000);
      }),
    );
    const { port } = await serve({ token: TOKEN, store });

    // Bootstrap: valid token on the dashboard root → session + 303.
    const boot = await raw(port, { path: `/?token=${TOKEN}&scan=scan-1` });
    expect(boot.status).toBe(303);
    expect(boot.headers.location).toBe("/?scan=scan-1");
    expect(boot.headers.location ?? "").not.toContain(TOKEN);
    expect(boot.headers["cache-control"]).toBe("no-store");
    expect(boot.headers["referrer-policy"]).toBe("no-referrer");
    const setCookie = boot.headers["set-cookie"];
    const line = (Array.isArray(setCookie) ? setCookie[0] : setCookie) ?? "";
    expect(line).toContain("HttpOnly");
    expect(line).toContain("SameSite=Strict");
    expect(line).toContain("Path=/");
    expect(line).not.toContain("Domain=");
    const cookie = sessionCookieOf(boot);
    expect(cookie).toMatch(
      new RegExp(String.raw`^codescan-ui-${String(port)}=\S+$`),
    );
    expect(cookie).not.toContain(TOKEN);

    // The cookie alone authenticates HTML assets, JSON api and SSE.
    const asset = await raw(port, {
      path: "/assets/app.js",
      headers: { cookie },
    });
    expect(asset.status).toBe(200);
    expect(asset.body).toBe("console.log(1)");
    expect(
      (await raw(port, { path: "/api/health", headers: { cookie } })).status,
    ).toBe(200);
    const sse = await raw(port, {
      path: "/api/scans/scan-1/progress",
      headers: { ...SSE_HEADERS, cookie },
    });
    expect(sse.status).toBe(200);
    expect(sse.headers["content-type"]).toContain("text/event-stream");
    expect(sse.body).toContain("event: done");

    // Without the cookie the same surface stays closed.
    expect((await raw(port, { path: "/assets/app.js" })).status).toBe(403);
    expect((await raw(port, { path: "/api/health" })).status).toBe(403);
    expect(
      (
        await raw(port, {
          path: "/",
          headers: { cookie: `codescan-ui-${String(port)}=x` },
        })
      ).status,
    ).toBe(403);

    // A cookie-authenticated mutation still dies on a foreign Origin.
    const foreign = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { ...MUTATION_HEADERS, cookie, origin: "http://evil.com" },
      body: "{}",
    });
    expect(foreign.status).toBe(403);

    // Wrong token bootstraps nothing; POST with a token is not a bootstrap.
    const bad = await raw(port, { path: "/?token=nope" });
    expect(bad.status).toBe(403);
    expect(bad.headers["set-cookie"]).toBeUndefined();
    const posted = await raw(port, {
      method: "POST",
      path: `/?token=${TOKEN}`,
      headers: MUTATION_HEADERS,
      body: "{}",
    });
    expect(posted.status).toBe(405);
    expect(posted.headers["set-cookie"]).toBeUndefined();

    // Query token keeps working for programmatic clients off the root —
    // without minting a cookie.
    const apiToken = await raw(port, { path: `/api/health?token=${TOKEN}` });
    expect(apiToken.status).toBe(200);
    expect(apiToken.headers["set-cookie"]).toBeUndefined();
  });

  it("rejects a session cookie minted by another server instance", async () => {
    const first = await serve({ token: TOKEN });
    const second = await serve({ token: TOKEN });
    const boot = await raw(first.port, { path: `/?token=${TOKEN}` });
    expect(boot.headers.location).toBe("/");
    const cookie = sessionCookieOf(boot);
    expect(
      (await raw(first.port, { path: "/api/health", headers: { cookie } }))
        .status,
    ).toBe(200);
    expect(
      (await raw(second.port, { path: "/api/health", headers: { cookie } }))
        .status,
    ).toBe(403);
  });
});

// ── static through the composed server ──

describe("static + api composition", () => {
  it("serves the SPA at / and never applies api semantics to it", async () => {
    const { port } = await serve();
    const res = await raw(port, { path: "/" });
    expect(res.status).toBe(200);
    expect(res.headers["content-security-policy"]).toContain(
      "default-src 'self'",
    );
    expect(res.body).toBe(INDEX_HTML);
  });

  it("API ids never reach the filesystem: /api/scans/../../ is gate/404-bound", async () => {
    const { port } = await serve();
    const res = await raw(port, { path: "/api/scans/..%2Fsecret" });
    expect([400, 404, 422]).toContain(res.status);
  });
});
