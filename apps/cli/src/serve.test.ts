import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ServeHandle } from "./serve.js";
import { serveReport } from "./serve.js";

const HTML = "<!doctype html><html><body>viewer</body></html>";
const OUTSIDE_SENTINEL = "outside-file-content-7c1a";

let dir = "";
let outsideDir = "";
let handle: ServeHandle | undefined;

const setup = async (): Promise<ServeHandle> => {
  dir = await mkdtemp(join(tmpdir(), "codescan-serve-"));
  await writeFile(join(dir, "index.html"), HTML);
  await writeFile(
    join(dir, "findings.json"),
    JSON.stringify({ schemaVersion: 1, findings: [], files: [] }),
  );
  await writeFile(join(dir, "summary.json"), "{}");
  handle = await serveReport(dir, { port: 0 });
  return handle;
};

afterEach(async () => {
  await handle?.close();
  handle = undefined;
  if (dir !== "") {
    await rm(dir, { recursive: true, force: true });
    dir = "";
  }
  if (outsideDir !== "") {
    await rm(outsideDir, { recursive: true, force: true });
    outsideDir = "";
  }
});

// Raw request helper — fetch() cannot set Host/Origin to foreign values.
const raw = (
  port: number,
  init: {
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    omitHost?: boolean;
  } = {},
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> =>
  new Promise((resolveRaw, rejectRaw) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: init.method ?? "GET",
        path: init.path ?? "/",
        headers: init.headers ?? {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolveRaw({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", rejectRaw);
    if (init.omitHost === true) {
      req.removeHeader("host");
    }
    req.end();
  });

// The report viewer is a single-file build — every script/style is
// inlined into index.html — so its CSP is its own (not the dashboard's):
// inline script/style pass, every other source collapses to 'none'.
const VIEWER_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

// The real single-file viewer build this server ships inside reports.
const BUILT_VIEWER = new URL("../../viewer/dist/index.html", import.meta.url)
  .pathname;

describe("serveReport", () => {
  it("GET / returns index.html as text/html (spec scenario)", async () => {
    const { url } = await setup();
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(HTML);
  });

  it("serves JSON files with the JSON MIME type", async () => {
    const { url } = await setup();
    const res = await fetch(`${url}findings.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const doc = (await res.json()) as { schemaVersion?: number };
    expect(doc.schemaVersion).toBe(1);
  });

  it("404s a missing file and 403s path traversal", async () => {
    const { url } = await setup();
    expect((await fetch(`${url}nope.json`)).status).toBe(404);
    expect((await fetch(`${url}../package.json`)).status).not.toBe(200);
    expect(
      (await fetch(`${url}%2e%2e%2f%2e%2e%2fetc%2fpasswd`)).status,
    ).not.toBe(200);
  });

  it("viewer responses carry nosniff + the viewer CSP over HTML, JSON and HEAD", async () => {
    const { url, port } = await setup();
    const html = await fetch(url);
    expect(html.status).toBe(200);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(html.headers.get("x-content-type-options")).toBe("nosniff");
    expect(html.headers.get("content-security-policy")).toBe(VIEWER_CSP);
    // no-store stays — report content must never hit a browser cache.
    expect(html.headers.get("cache-control")).toBe("no-store");

    const json = await fetch(`${url}findings.json`);
    expect(json.status).toBe(200);
    expect(json.headers.get("x-content-type-options")).toBe("nosniff");
    expect(json.headers.get("content-security-policy")).toBe(VIEWER_CSP);
    expect(json.headers.get("cache-control")).toBe("no-store");

    const head = await raw(port, { method: "HEAD", path: "/" });
    expect(head.status).toBe(200);
    expect(head.headers["x-content-type-options"]).toBe("nosniff");
    expect(head.headers["content-security-policy"]).toBe(VIEWER_CSP);
    expect(head.headers["cache-control"]).toBe("no-store");
    expect(head.body).toBe("");
  });

  // The viewer dist exists in lanes that build it (cli test builds it
  // first); other lanes skip rather than pass vacuously.
  it.runIf(existsSync(BUILT_VIEWER))(
    "serves the built viewer document under its CSP with intact bytes",
    async () => {
      const built = await readFile(BUILT_VIEWER, "utf8");
      // The CSP only works because the bundle is self-contained: every
      // script/style is inline — no external src/href/resource fetches.
      expect(built).not.toMatch(/<script[^>]*\ssrc=/);
      expect(built).not.toMatch(/<link\b/);
      expect(built).not.toMatch(/<img[^>]*\ssrc=(?!["']?data:)/);
      const { url } = await setup();
      await writeFile(join(dir, "viewer.html"), built);
      const res = await fetch(`${url}viewer.html`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toBe(VIEWER_CSP);
      expect(await res.text()).toBe(built);
    },
  );

  it("binds loopback only", async () => {
    const { url, port } = await setup();
    expect(url).toBe(`http://127.0.0.1:${port}/`);
  });

  it("fails when the report directory does not exist", async () => {
    await expect(serveReport("/no/such/dir", { port: 0 })).rejects.toThrow(
      /report directory not found/,
    );
  });
});

describe("serveReport — Host/Origin gate", () => {
  it("rejects a foreign Host with a matching foreign Origin", async () => {
    const { port } = await setup();
    const res = await raw(port, {
      path: "/findings.json",
      headers: { host: `evil.com:${port}`, origin: `http://evil.com:${port}` },
    });
    expect(res.status).toBe(403);
    expect(res.body).not.toContain("schemaVersion");
  });

  it("rejects a loopback Host on the wrong port", async () => {
    const { port } = await setup();
    for (const host of [`127.0.0.1:${port + 1}`, `localhost:${port + 1}`]) {
      const res = await raw(port, {
        path: "/findings.json",
        headers: { host },
      });
      expect(res.status).toBe(403);
    }
  });

  it("rejects a missing Host before any file is read", async () => {
    const { port } = await setup();
    const res = await raw(port, { path: "/findings.json", omitHost: true });
    expect(res.status).not.toBe(200);
    expect(res.body).not.toContain("schemaVersion");
  });

  it("rejects a mismatched Origin on a loopback Host", async () => {
    const { port } = await setup();
    for (const origin of [
      "http://evil.com",
      "null",
      `http://127.0.0.1:${port + 1}`,
      `https://127.0.0.1:${port}`,
    ]) {
      const res = await raw(port, {
        path: "/findings.json",
        headers: { host: `127.0.0.1:${port}`, origin },
      });
      expect(res.status).toBe(403);
    }
  });

  it("serves GET and HEAD with a loopback Host and matching Origin", async () => {
    const { port } = await setup();
    const get = await raw(port, {
      path: "/findings.json",
      headers: {
        host: `localhost:${port}`,
        origin: `http://localhost:${port}`,
      },
    });
    expect(get.status).toBe(200);
    const head = await raw(port, {
      method: "HEAD",
      path: "/findings.json",
      headers: {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
      },
    });
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
  });

  it("rejects a foreign Host on HEAD too", async () => {
    const { port } = await setup();
    const res = await raw(port, {
      method: "HEAD",
      path: "/findings.json",
      headers: { host: "evil.com" },
    });
    expect(res.status).toBe(403);
  });
});

describe("serveReport — symlink containment", () => {
  const setupOutside = async (): Promise<string> => {
    outsideDir = await mkdtemp(join(tmpdir(), "codescan-outside-"));
    await writeFile(join(outsideDir, "secret.txt"), OUTSIDE_SENTINEL);
    return outsideDir;
  };

  it("refuses a symlink inside the report dir pointing outside", async () => {
    const { url, port } = await setup();
    const outside = await setupOutside();
    await symlink(join(outside, "secret.txt"), join(dir, "linked.txt"));
    const res = await fetch(`${url}linked.txt`);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(OUTSIDE_SENTINEL);
    const head = await raw(port, { method: "HEAD", path: "/linked.txt" });
    expect(head.status).toBe(403);
  });

  it("refuses a file under a symlinked parent directory pointing outside", async () => {
    const { url } = await setup();
    const outside = await setupOutside();
    await symlink(outside, join(dir, "linked-dir"), "dir");
    const res = await fetch(`${url}linked-dir/secret.txt`);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(OUTSIDE_SENTINEL);
  });

  it("still serves a symlink whose target stays inside the report dir", async () => {
    const { url } = await setup();
    await symlink(join(dir, "findings.json"), join(dir, "alias.json"));
    const res = await fetch(`${url}alias.json`);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { schemaVersion?: number };
    expect(doc.schemaVersion).toBe(1);
  });
});

describe("serveReport token gate", () => {
  const TOKEN = "t-0123456789";

  const setupWithToken = async (): Promise<ServeHandle> => {
    dir = await mkdtemp(join(tmpdir(), "codescan-serve-"));
    await writeFile(join(dir, "index.html"), HTML);
    await writeFile(join(dir, "findings.json"), "{}");
    handle = await serveReport(dir, { port: 0, token: TOKEN });
    return handle;
  };

  it("refuses requests without a token or cookie (403)", async () => {
    const { port } = await setupWithToken();
    expect((await raw(port)).status).toBe(403);
    expect((await raw(port, { path: "/findings.json" })).status).toBe(403);
  });

  it("GET /?token= sets a session cookie, which then authorises reads", async () => {
    const { port } = await setupWithToken();
    const boot = await raw(port, { path: `/?token=${TOKEN}` });
    expect(boot.status).toBe(303);
    expect(boot.headers.location).toBe("/");
    const cookie = String(boot.headers["set-cookie"]).split(";")[0] ?? "";
    const res = await raw(port, {
      path: "/findings.json",
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    expect((await raw(port, { path: "/?token=wrong" })).status).toBe(403);
  });
});
