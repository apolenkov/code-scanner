import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ServeHandle } from "./scan-command/serve.js";
import { serveReport } from "./scan-command/serve.js";
import { createStateCell, requireCell, setCell } from "./scan-command/state-cell.js";
import { forEachSequential } from "./test-utils/async-fixture/async-fixture.js";
import { createMutableArray } from "./ui/lifecycle/mutable-collections.js";

const FOREIGN_HOST = "evil.com";

const HTML = "<!doctype html><html><body>viewer</body></html>";
const OUTSIDE_SENTINEL = "outside-file-content-7c1a";

const dir = createStateCell("");
const outsideDir = createStateCell("");
const handle = createStateCell<ServeHandle | undefined>(undefined);

const setup = async (): Promise<ServeHandle> => {
  setCell(dir, await mkdtemp(join(tmpdir(), "codescan-serve-")));
  await writeFile(join(dir.get(), "index.html"), HTML);
  await writeFile(
    join(dir.get(), "findings.json"),
    JSON.stringify({ schemaVersion: 1, findings: [], files: [] }),
  );
  await writeFile(join(dir.get(), "summary.json"), "{}");
  setCell(handle, await serveReport(dir.get(), { port: 0 }));
  return requireCell(handle);
};

afterEach(async () => {
  await handle.get()?.close();
  setCell(handle, undefined);
  if (dir.get() !== "") {
    await rm(dir.get(), { recursive: true, force: true });
    setCell(dir, "");
  }
  if (outsideDir.get() !== "") {
    await rm(outsideDir.get(), { recursive: true, force: true });
    setCell(outsideDir, "");
  }
});

type HeaderValue = string | string[] | undefined;
type RawHeaders = Record<string, HeaderValue>;

interface RawRequestInit {
  readonly method?: string;
  readonly path?: string;
  readonly headers?: Record<string, string>;
  readonly omitHost?: boolean;
}

interface RawResponse {
  readonly status: number;
  readonly headers: RawHeaders;
  readonly body: string;
}

const collectRawResponse = (
  res: IncomingMessage,
  resolveRaw: (value: RawResponse) => void,
): void => {
  const chunks = createMutableArray<Buffer>();
  res.on("data", (chunk: Buffer) => chunks.push(chunk));
  res.on("end", () => {
    resolveRaw({
      status: res.statusCode ?? 0,
      headers: res.headers,
      body: Buffer.concat(chunks).toString("utf8"),
    });
  });
};

// Raw request helper — fetch() cannot set Host/Origin to foreign values.
const raw = (port: number, init: RawRequestInit = {}): Promise<RawResponse> =>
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
        collectRawResponse(res, resolveRaw);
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
const BUILT_VIEWER = new URL("../../viewer/dist/index.html", import.meta.url).pathname;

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
    expect((await fetch(`${url}%2e%2e%2f%2e%2e%2fetc%2fpasswd`)).status).not.toBe(200);
  });
});

describe("serveReport — viewer responses", () => {
  it("viewer responses carry nosniff + the viewer CSP over HTML, JSON and HEAD", async () => {
    const { url, port } = await setup();
    await expectHtmlViewerHeaders(url);
    await expectJsonViewerHeaders(url);
    await expectHeadViewerHeaders(port);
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
      await writeFile(join(dir.get(), "viewer.html"), built);
      const res = await fetch(`${url}viewer.html`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toBe(VIEWER_CSP);
      expect(await res.text()).toBe(built);
    },
  );
});

describe("serveReport — binding and startup", () => {
  it("binds loopback only", async () => {
    const { url, port } = await setup();
    expect(url).toBe(`http://127.0.0.1:${String(port)}/`);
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
      headers: { host: `evil.com:${String(port)}`, origin: `http://evil.com:${String(port)}` },
    });
    expect(res.status).toBe(403);
    expect(res.body).not.toContain("schemaVersion");
  });

  it("rejects a loopback Host on the wrong port", async () => {
    const { port } = await setup();
    await forEachSequential(
      [`127.0.0.1:${String(port + 1)}`, `localhost:${String(port + 1)}`],
      async (host) => {
        const res = await raw(port, {
          path: "/findings.json",
          headers: { host },
        });
        expect(res.status).toBe(403);
      },
    );
  });
});

describe("serveReport — Origin validation", () => {
  it("rejects a missing Host before any file is read", async () => {
    const { port } = await setup();
    const res = await raw(port, { path: "/findings.json", omitHost: true });
    expect(res.status).not.toBe(200);
    expect(res.body).not.toContain("schemaVersion");
  });

  it("rejects a mismatched Origin on a loopback Host", async () => {
    const { port } = await setup();
    await forEachSequential(
      [
        `http://${FOREIGN_HOST}`,
        "null",
        `http://127.0.0.1:${String(port + 1)}`,
        `https://127.0.0.1:${String(port)}`,
      ],
      async (origin) => {
        const res = await raw(port, {
          path: "/findings.json",
          headers: { host: `127.0.0.1:${String(port)}`, origin },
        });
        expect(res.status).toBe(403);
      },
    );
  });
});

describe("serveReport — loopback Host and Origin", () => {
  it("serves GET and HEAD with a loopback Host and matching Origin", async () => {
    const { port } = await setup();
    await expectLoopbackGetAndHead(port);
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
  it("refuses a symlink inside the report dir pointing outside", async () => {
    const { url, port } = await setup();
    const outside = await setupOutside();
    await symlink(join(outside, "secret.txt"), join(dir.get(), "linked.txt"));
    const res = await fetch(`${url}linked.txt`);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(OUTSIDE_SENTINEL);
    const head = await raw(port, { method: "HEAD", path: "/linked.txt" });
    expect(head.status).toBe(403);
  });

  it("refuses a file under a symlinked parent directory pointing outside", async () => {
    const { url } = await setup();
    const outside = await setupOutside();
    await symlink(outside, join(dir.get(), "linked-dir"), "dir");
    const res = await fetch(`${url}linked-dir/secret.txt`);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(OUTSIDE_SENTINEL);
  });

  it("still serves a symlink whose target stays inside the report dir", async () => {
    const { url } = await setup();
    await symlink(join(dir.get(), "findings.json"), join(dir.get(), "alias.json"));
    const res = await fetch(`${url}alias.json`);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { schemaVersion?: number };
    expect(doc.schemaVersion).toBe(1);
  });
});

describe("serveReport token gate", () => {
  const TOKEN = "t-0123456789";

  it("refuses requests without a token or cookie (403)", async () => {
    const { port } = await setupTokenServer(TOKEN);
    expect((await raw(port)).status).toBe(403);
    expect((await raw(port, { path: "/findings.json" })).status).toBe(403);
  });

  it("GET /?token= sets a session cookie, which then authorises reads", async () => {
    const { port } = await setupTokenServer(TOKEN);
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

const setupTokenServer = async (token: string): Promise<ServeHandle> => {
  setCell(dir, await mkdtemp(join(tmpdir(), "codescan-serve-")));
  await writeFile(join(dir.get(), "index.html"), HTML);
  await writeFile(join(dir.get(), "findings.json"), "{}");
  setCell(handle, await serveReport(dir.get(), { port: 0, token }));
  return requireCell(handle);
};

const setupOutside = async (): Promise<string> => {
  setCell(outsideDir, await mkdtemp(join(tmpdir(), "codescan-outside-")));
  await writeFile(join(outsideDir.get(), "secret.txt"), OUTSIDE_SENTINEL);
  return outsideDir.get();
};

const expectHtmlViewerHeaders = async (url: string): Promise<void> => {
  const html = await fetch(url);
  expect(html.status).toBe(200);
  expect(html.headers.get("content-type")).toContain("text/html");
  expect(html.headers.get("x-content-type-options")).toBe("nosniff");
  expect(html.headers.get("content-security-policy")).toBe(VIEWER_CSP);
  // no-store stays — report content must never hit a browser cache.
  expect(html.headers.get("cache-control")).toBe("no-store");
};

const expectJsonViewerHeaders = async (url: string): Promise<void> => {
  const json = await fetch(`${url}findings.json`);
  expect(json.status).toBe(200);
  expect(json.headers.get("x-content-type-options")).toBe("nosniff");
  expect(json.headers.get("content-security-policy")).toBe(VIEWER_CSP);
  expect(json.headers.get("cache-control")).toBe("no-store");
};

const expectHeadViewerHeaders = async (port: number): Promise<void> => {
  const head = await raw(port, { method: "HEAD", path: "/" });
  expect(head.status).toBe(200);
  expect(head.headers["x-content-type-options"]).toBe("nosniff");
  expect(head.headers["content-security-policy"]).toBe(VIEWER_CSP);
  expect(head.headers["cache-control"]).toBe("no-store");
  expect(head.body).toBe("");
};

const expectLoopbackGetAndHead = async (port: number): Promise<void> => {
  const get = await raw(port, {
    path: "/findings.json",
    headers: {
      host: `localhost:${String(port)}`,
      origin: `http://localhost:${String(port)}`,
    },
  });
  expect(get.status).toBe(200);
  const head = await raw(port, {
    method: "HEAD",
    path: "/findings.json",
    headers: {
      host: `127.0.0.1:${String(port)}`,
      origin: `http://127.0.0.1:${String(port)}`,
    },
  });
  expect(head.status).toBe(200);
  expect(head.body).toBe("");
};
