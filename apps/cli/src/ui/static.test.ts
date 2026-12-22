import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { createStateCell, setCell } from "../scan-command/state-cell.js";
import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import { serveUiStatic, uiStaticDirCandidates } from "./static.js";

const HTML = "<!doctype html><html><body>dashboard</body></html>";
const JS = "console.log('app');";

const defaultBundle: Readonly<Record<string, string>> = {
  "index.html": HTML,
  "assets/app.js": JS,
};

const bundleDir = createStateCell("");
const activeServer = createStateCell<Server | undefined>(undefined);

const writeBundle = async (
  root: string,
  files: Readonly<Record<string, string>>,
): Promise<void> => {
  await forEachSequential(Object.entries(files), async ([name, content]) => {
    const path = join(root, name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, content);
  });
};

const listenStatic = async (root: string): Promise<string> => {
  const server = createServer((req, res) => {
    serveUiStatic(req, res, root).catch(() => res.destroy());
  });
  setCell(activeServer, server);
  await new Promise<void>((resolveListen) => {
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return `http://127.0.0.1:${String(port)}`;
};

const serveBundle = async (
  files: Readonly<Record<string, string>> = defaultBundle,
): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-ui-static-"));
  setCell(bundleDir, root);
  await writeBundle(root, files);
  return listenStatic(root);
};

const closeActiveServer = async (): Promise<void> => {
  const server = activeServer.get();
  if (server === undefined) {
    return;
  }
  await new Promise<void>((resolveClose) => {
    server.close(() => {
      resolveClose();
    });
  });
  setCell(activeServer, undefined);
};

const rawGetStatus = async (url: string, path: string): Promise<number> =>
  new Promise<number>((resolveStatus) => {
    const req = request(url, { method: "GET", path }, (res) => {
      resolveStatus(res.statusCode ?? 0);
    });
    req.end();
  });

afterEach(async () => {
  await closeActiveServer();
  const root = bundleDir.get();
  if (root !== "") {
    await rm(root, { recursive: true, force: true });
    setCell(bundleDir, "");
  }
});

describe("serveUiStatic directory candidates", () => {
  it("finds dashboard dist from source and emitted CLI module layouts", () => {
    const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
    const dashboardDist = join(repoRoot, "apps/dashboard/dist");
    const sourceModuleUrl = pathToFileURL(join(repoRoot, "apps/cli/src/main.js")).href;
    const emittedModuleUrl = pathToFileURL(
      join(repoRoot, "apps/cli/dist/apps/cli/src/main.js"),
    ).href;

    expect(uiStaticDirCandidates(sourceModuleUrl)[0]).toBe(dashboardDist);
    expect(uiStaticDirCandidates(emittedModuleUrl)[2]).toBe(dashboardDist);
  });
});

describe("serveUiStatic responses", () => {
  it("serves / as index.html with CSP, no-store and nosniff", async () => {
    const url = await serveBundle();
    const res = await fetch(`${url}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe(HTML);
  });

  it("serves assets with the right MIME type", async () => {
    const url = await serveBundle();
    const res = await fetch(`${url}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expect(await res.text()).toBe(JS);
  });

  it("falls back to index.html for extensionless SPA routes", async () => {
    const url = await serveBundle();
    const res = await fetch(`${url}/scan/42/settings`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(HTML);
  });
});

describe("serveUiStatic asset routing", () => {
  it("404s a missing asset path (has an extension — not a route)", async () => {
    const url = await serveBundle();
    const res = await fetch(`${url}/assets/missing.js`);
    expect(res.status).toBe(404);
  });

  it("404s a missing asset behind a percent-encoded dot", async () => {
    const url = await serveBundle();
    // The lookup decodes /app%2Ejs to the missing /app.js, so the
    // 404-vs-fallback call must read the extension from the decoded
    // path too — not serve index.html as a client route.
    const res = await fetch(`${url}/app%2Ejs`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).not.toContain("text/html");
  });
});

describe("serveUiStatic symlink confinement", () => {
  it("403s a leaf symlink pointing outside the bundle root", async () => {
    const url = await serveBundle();
    const outside = await mkdtemp(join(tmpdir(), "codescan-ui-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "SECRET-DATA");
      await symlink(join(outside, "secret.txt"), join(bundleDir.get(), "leak.txt"));
      const res = await fetch(`${url}/leak.txt`);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("SECRET-DATA");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("403s a file reached through a symlinked parent directory", async () => {
    const url = await serveBundle();
    const outside = await mkdtemp(join(tmpdir(), "codescan-ui-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "SECRET-DATA");
      await symlink(outside, join(bundleDir.get(), "linked"));
      const res = await fetch(`${url}/linked/secret.txt`);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("SECRET-DATA");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("serveUiStatic allowed symlinks", () => {
  it("serves a symlink whose target stays inside the bundle root", async () => {
    const url = await serveBundle();
    await symlink(join(bundleDir.get(), "assets/app.js"), join(bundleDir.get(), "app-alias.js"));
    const res = await fetch(`${url}/app-alias.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(JS);
  });
});

describe("serveUiStatic path traversal", () => {
  it("403s path traversal, raw and percent-encoded", async () => {
    const url = await serveBundle();
    // fetch() normalizes a literal ".." away client-side; a raw request
    // line still carries it, so exercise that path with node:http.
    const rawStatus = await rawGetStatus(url, "/../x");
    expect(rawStatus).toBe(403);
    expect((await fetch(`${url}/%2e%2e%2f%2e%2e%2fetc%2fpasswd`)).status).toBe(403);
    expect((await fetch(`${url}/..%5c..%5csecret`)).status).toBe(403);
  });

  it("403s malformed percent-encoding instead of crashing", async () => {
    const url = await serveBundle();
    // A truncated escape throws inside decodeURIComponent — it must map
    // to "outside" (403), not an unhandled rejection.
    const rawStatus = await rawGetStatus(url, "/%e0%a4");
    expect(rawStatus).toBe(403);
    const lonePercent = await rawGetStatus(url, "/%");
    expect(lonePercent).toBe(403);
  });
});

describe("serveUiStatic HTTP methods", () => {
  it("HEAD answers headers without a body", async () => {
    const url = await serveBundle();
    const res = await fetch(`${url}/`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("405s methods that are not GET/HEAD", async () => {
    const url = await serveBundle();
    const res = await fetch(`${url}/index.html`, { method: "POST" });
    expect(res.status).toBe(405);
  });
});

describe("serveUiStatic missing build", () => {
  it("503s navigations when the dashboard build is absent", async () => {
    const url = await serveBundle({});
    const res = await fetch(`${url}/`);
    expect(res.status).toBe(503);
  });
});
