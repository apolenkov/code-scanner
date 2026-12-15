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

const dir = createStateCell("");
const server = createStateCell<Server | undefined>(undefined);
const base = createStateCell("");

const setup = async (
  files: Readonly<Record<string, string>> = {
    "index.html": HTML,
    "assets/app.js": JS,
  },
): Promise<string> => {
  setCell(dir, await mkdtemp(join(tmpdir(), "codescan-ui-static-")));
  await forEachSequential(Object.entries(files), async ([name, content]) => {
    const path = join(dir.get(), name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, content);
  });
  const listeningServer = createServer((req, res) => {
    serveUiStatic(req, res, dir.get()).catch(() => res.destroy());
  });
  setCell(server, listeningServer);
  await new Promise<void>((resolveListen) => {
    listeningServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = listeningServer.address();
  setCell(
    base,
    `http://127.0.0.1:${String(typeof address === "object" && address !== null ? address.port : 0)}`,
  );
  return base.get();
};

afterEach(async () => {
  await new Promise<void>((resolveClose) => {
    server.get()?.close(() => resolveClose());
    if (server.get() === undefined) {
      resolveClose();
    }
  });
  setCell(server, undefined);
  if (dir.get() !== "") {
    await rm(dir.get(), { recursive: true, force: true });
    setCell(dir, "");
  }
});

describe("serveUiStatic", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
  caseStep0004();
  caseStep0005();
  caseStep0006();
  caseStep0007();
});

function caseStep0001(): void {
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
  it("serves / as index.html with CSP, no-store and nosniff", async () => {
    const url = await setup();
    const res = await fetch(`${url}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe(HTML);
  });
}

function caseStep0002(): void {
  it("serves assets with the right MIME type", async () => {
    const url = await setup();
    const res = await fetch(`${url}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expect(await res.text()).toBe(JS);
  });
  it("falls back to index.html for extensionless SPA routes", async () => {
    const url = await setup();
    const res = await fetch(`${url}/scan/42/settings`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(HTML);
  });
  it("404s a missing asset path (has an extension — not a route)", async () => {
    const url = await setup();
    const res = await fetch(`${url}/assets/missing.js`);
    expect(res.status).toBe(404);
  });
}

function caseStep0003(): void {
  it("404s a missing asset behind a percent-encoded dot", async () => {
    const url = await setup();
    // The lookup decodes /app%2Ejs to the missing /app.js, so the
    // 404-vs-fallback call must read the extension from the decoded
    // path too — not serve index.html as a client route.
    const res = await fetch(`${url}/app%2Ejs`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).not.toContain("text/html");
  });
  it("403s a leaf symlink pointing outside the bundle root", async () => {
    const url = await setup();
    const outside = await mkdtemp(join(tmpdir(), "codescan-ui-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "SECRET-DATA");
      await symlink(join(outside, "secret.txt"), join(dir.get(), "leak.txt"));
      const res = await fetch(`${url}/leak.txt`);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("SECRET-DATA");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
}

function caseStep0004(): void {
  it("403s a file reached through a symlinked parent directory", async () => {
    const url = await setup();
    const outside = await mkdtemp(join(tmpdir(), "codescan-ui-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "SECRET-DATA");
      await symlink(outside, join(dir.get(), "linked"));
      const res = await fetch(`${url}/linked/secret.txt`);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("SECRET-DATA");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
  it("serves a symlink whose target stays inside the bundle root", async () => {
    const url = await setup();
    await symlink(join(dir.get(), "assets/app.js"), join(dir.get(), "app-alias.js"));
    const res = await fetch(`${url}/app-alias.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(JS);
  });
}

function caseStep0005(): void {
  it("403s path traversal, raw and percent-encoded", async () => {
    const url = await setup();
    // fetch() normalizes a literal ".." away client-side; a raw request
    // line still carries it, so exercise that path with node:http.
    const rawStatus = await new Promise<number>((resolveStatus) => {
      const req = request(url, { method: "GET", path: "/../x" }, (res) =>
        resolveStatus(res.statusCode ?? 0),
      );
      req.end();
    });
    expect(rawStatus).toBe(403);
    expect((await fetch(`${url}/%2e%2e%2f%2e%2e%2fetc%2fpasswd`)).status).toBe(403);
    expect((await fetch(`${url}/..%5c..%5csecret`)).status).toBe(403);
  });
}

function caseStep0006(): void {
  it("403s malformed percent-encoding instead of crashing", async () => {
    const url = await setup();
    // A truncated escape throws inside decodeURIComponent — it must map
    // to "outside" (403), not an unhandled rejection.
    const rawStatus = await new Promise<number>((resolveStatus) => {
      const req = request(url, { method: "GET", path: "/%e0%a4" }, (res) =>
        resolveStatus(res.statusCode ?? 0),
      );
      req.end();
    });
    expect(rawStatus).toBe(403);
    const lonePercent = await new Promise<number>((resolveStatus) => {
      const req = request(url, { method: "GET", path: "/%" }, (res) =>
        resolveStatus(res.statusCode ?? 0),
      );
      req.end();
    });
    expect(lonePercent).toBe(403);
  });
}

function caseStep0007(): void {
  it("HEAD answers headers without a body", async () => {
    const url = await setup();
    const res = await fetch(`${url}/`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });
  it("405s methods that are not GET/HEAD", async () => {
    const url = await setup();
    const res = await fetch(`${url}/index.html`, { method: "POST" });
    expect(res.status).toBe(405);
  });
  it("503s navigations when the dashboard build is absent", async () => {
    const url = await setup({});
    const res = await fetch(`${url}/`);
    expect(res.status).toBe(503);
  });
}
