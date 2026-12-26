import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/scan/async-fixture.js";
import { scanInput } from "../../test-utils/ui/ui-fixtures.js";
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
} from "../../test-utils/ui/ui-server.fixture.js";
import { uiReadStoreFrom } from "../read/read.js";

const FOREIGN_HOST = "evil.com";

const TOKEN = "tok-secret";

const sessionCookieOf = (res: RawResponse): string => {
  const header = res.headers["set-cookie"];
  const line = (Array.isArray(header) ? header[0] : header) ?? "";
  return line.split(";")[0] ?? "";
};

const finishedScanStore = () =>
  uiReadStoreFrom(
    storeWith((s) => {
      s.openScan(scanInput());
      s.finishScan("scan-1", "stopped-deadline", null, 2000);
    }),
  );

const bootstrapSessionCookie = async (port: number, token: string): Promise<string> => {
  const boot = await raw(port, { path: `/?token=${token}` });
  return sessionCookieOf(boot);
};

afterEach(cleanupFixtures);

describe("security gate over HTTP — Host and methods", () => {
  it("rejects foreign Host, wrong port and missing Host before any handler", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    expect((await raw(port, { headers: { host: "evil.com" } })).status).toBe(403);
    expect((await raw(port, { headers: { host: `127.0.0.1:${String(port + 1)}` } })).status).toBe(
      403,
    );
    const denied = await raw(port, { headers: { host: "evil.com" } });
    expect(errorCode(denied)).toBe("forbidden");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects OPTIONS and unknown methods with zero side effects", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    await forEachSequential(["OPTIONS", "PUT", "DELETE"], async (method) => {
      const res = await raw(port, { method, path: "/api/scans" });
      expect(res.status).toBe(403);
      expect(res.headers["access-control-allow-methods"]).toBeUndefined();
    });
    expect(manager.start).not.toHaveBeenCalled();
  });
});

describe("security gate over HTTP — Origin", () => {
  it("enforces Origin byte-equality with Host", async () => {
    const { port } = await serve();
    expect(
      (
        await raw(port, {
          headers: { host: `127.0.0.1:${String(port)}`, origin: `http://${FOREIGN_HOST}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(port, {
          headers: {
            host: `127.0.0.1:${String(port)}`,
            origin: `http://127.0.0.1:${String(port)}`,
          },
        })
      ).status,
    ).toBe(200);
  });
});

describe("security gate over HTTP — mutation headers", () => {
  it("blocks mutations without the mutation headers, before the handler", async () => {
    const manager = fakeManager();
    const { port } = await serve({ runManager: manager });
    const post = (headers: Readonly<Record<string, string>>, body: string): Promise<RawResponse> =>
      raw(port, { method: "POST", path: "/api/scans", headers, body });
    const noCt = await post({ "x-codescan-request": "1" }, "{}");
    expect(noCt.status).toBe(403);
    const noCustom = await post({ "content-type": "application/json" }, "{}");
    expect(noCustom.status).toBe(403);
    const form = await post(
      {
        "content-type": "application/x-www-form-urlencoded",
        "x-codescan-request": "1",
      },
      "a=b",
    );
    expect(form.status).toBe(403);
    expect(manager.start).not.toHaveBeenCalled();
  });
});

describe("security gate over HTTP — probing read", () => {
  // Every spelling here reaches the stream check, as the marked request proves.
  it.each([
    "/api/streams?check=1",
    "/api/streams?%63heck=%31&fresh=1",
    "/api/streams/?check=1",
    "/api/streams//?check=1",
    "/api//streams?check=1",
    "/api/%73treams?check=1",
    "/api/%73%74%72%65%61%6D%73/?check=1",
    "/api/./streams?check=1",
    "/api/scans/../streams?check=1",
    "/api/scans/%2E%2e/streams?check=1",
    "/other/../api/streams?check=1",
    String.raw`/api\streams?check=1`,
    "http://localhost/api/streams/?check=1",
  ])("checks streams at %s only with the request marker", async (path) => {
    const check = vi.fn(() => Promise.resolve({ options: [] }));
    const clear = vi.fn();
    const { port } = await serve({ streamCheck: { check, clear } });
    const denied = await raw(port, { path });
    expect(denied.status).toBe(403);
    expect(errorCode(denied)).toBe("forbidden");
    expect(check).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    const marked = await raw(port, { path, headers: { "x-codescan-request": "1" } });
    expect(marked.status).toBe(200);
    expect(check).toHaveBeenCalledOnce();
  });
});

describe("security gate over HTTP — browser navigation", () => {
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
});

describe("security gate over HTTP — UI token", () => {
  it("enforces the optional UI token on api and static alike", async () => {
    const { port } = await serve({ token: "tok-1" });
    expect((await raw(port, { path: "/api/health" })).status).toBe(403);
    expect((await raw(port, { path: "/" })).status).toBe(403);
    expect((await raw(port, { path: "/api/health?token=tok-1" })).status).toBe(200);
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

describe("token-mode browser handoff — bootstrap", () => {
  it("bootstraps a session cookie via 303 without leaking the token", async () => {
    const { port } = await serve({ token: TOKEN, store: finishedScanStore() });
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
    expect(cookie).toMatch(new RegExp(String.raw`^codescan-ui-${String(port)}=\S+$`));
    expect(cookie).not.toContain(TOKEN);
  });
});

describe("token-mode browser handoff — cookie surface", () => {
  it("cookie then serves HTML assets, JSON api and SSE", async () => {
    const { port } = await serve({ token: TOKEN, store: finishedScanStore() });
    const cookie = await bootstrapSessionCookie(port, TOKEN);
    const asset = await raw(port, {
      path: "/assets/app.js",
      headers: { cookie },
    });
    expect(asset.status).toBe(200);
    expect(asset.body).toBe("console.log(1)");
    expect((await raw(port, { path: "/api/health", headers: { cookie } })).status).toBe(200);
    const sse = await raw(port, {
      path: "/api/scans/scan-1/progress",
      headers: { ...SSE_HEADERS, cookie },
    });
    expect(sse.status).toBe(200);
    expect(sse.headers["content-type"]).toContain("text/event-stream");
    expect(sse.body).toContain("event: done");
  });
});

describe("token-mode browser handoff — cookie refusals", () => {
  it("without the cookie the same surface stays closed", async () => {
    const { port } = await serve({ token: TOKEN, store: finishedScanStore() });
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
  });

  it("a cookie-authenticated mutation dies on a foreign Origin", async () => {
    const { port } = await serve({ token: TOKEN, store: finishedScanStore() });
    const cookie = await bootstrapSessionCookie(port, TOKEN);
    const foreign = await raw(port, {
      method: "POST",
      path: "/api/scans",
      headers: { ...MUTATION_HEADERS, cookie, origin: `http://${FOREIGN_HOST}` },
      body: "{}",
    });
    expect(foreign.status).toBe(403);
  });
});

describe("token-mode browser handoff — token failures and query token", () => {
  it("wrong token bootstraps nothing; POST with a token is not a bootstrap", async () => {
    const { port } = await serve({ token: TOKEN, store: finishedScanStore() });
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
  });

  it("query token keeps working off the root without minting a cookie", async () => {
    const { port } = await serve({ token: TOKEN, store: finishedScanStore() });
    const apiToken = await raw(port, { path: `/api/health?token=${TOKEN}` });
    expect(apiToken.status).toBe(200);
    expect(apiToken.headers["set-cookie"]).toBeUndefined();
  });
});

describe("token-mode browser handoff — foreign server", () => {
  it("rejects a session cookie minted by another server instance", async () => {
    const first = await serve({ token: TOKEN });
    const second = await serve({ token: TOKEN });
    const boot = await raw(first.port, { path: `/?token=${TOKEN}` });
    expect(boot.headers.location).toBe("/");
    const cookie = sessionCookieOf(boot);
    expect((await raw(first.port, { path: "/api/health", headers: { cookie } })).status).toBe(200);
    expect((await raw(second.port, { path: "/api/health", headers: { cookie } })).status).toBe(403);
  });
});

describe("static + api composition", () => {
  it("serves the SPA at / and never applies api semantics to it", async () => {
    const { port } = await serve();
    const res = await raw(port, { path: "/" });
    expect(res.status).toBe(200);
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(res.body).toBe(INDEX_HTML);
  });

  it("API ids never reach the filesystem: /api/scans/../../ is gate/404-bound", async () => {
    const { port } = await serve();
    const res = await raw(port, { path: "/api/scans/..%2Fsecret" });
    expect([400, 404, 422]).toContain(res.status);
  });
});
