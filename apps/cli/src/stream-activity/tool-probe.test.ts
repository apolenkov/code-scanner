import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import { execProbe, httpProbeOnce } from "./tool-probe.js";

const servers = createMutableArray<Server>();

const listen = (handler: Parameters<typeof createServer>[1]): Promise<number> =>
  new Promise((resolveListen) => {
    const server = createServer(handler);
    servers.push(server);
    server.listen(0, "127.0.0.1", () => resolveListen((server.address() as AddressInfo).port));
  });

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

describe("execProbe", () => {
  const probe = execProbe({ PATH: "" });
  caseStep0001(probe);
  caseStep0002(probe);
  caseStep0003(probe);
});

describe("httpProbeOnce", () => {
  caseStep0004();
  caseStep0005();
  caseStep0006();
});

describe("httpProbeOnce server errors", () => {
  it("does not report a 5xx as a healthy endpoint", async () => {
    // A reachable but broken service must fail the preflight: ok:true would
    // report the stream as ready and let the scan fail later.
    const port = await listen((_req, res) => {
      res.writeHead(503);
      res.end("unavailable");
    });
    await expect(httpProbeOnce(`http://127.0.0.1:${String(port)}/`)).resolves.toMatchObject({
      ok: false,
      detail: "HTTP 503",
    });
  });
});

describe("probe guards", () => {
  it("turns a synchronously invalid command into a failed probe", async () => {
    // A NUL byte in an operator-provided command makes execFile throw before
    // it returns a child: the preflight must report it, not crash.
    const probe = execProbe({ PATH: process.env.PATH });
    await expect(probe("bad\0cmd", [])).resolves.toMatchObject({ ok: false });
  });

  it("turns an unparsable endpoint into a failed probe", async () => {
    await expect(httpProbeOnce("not a url")).resolves.toMatchObject({
      ok: false,
    });
  });
});

function caseStep0004(): void {
  it("does not expose a rejected fetch cause containing endpoint credentials", async () => {
    const endpoint =
      "https://SYNTHETIC_USER:SYNTHETIC_PASSWORD@example.invalid/check?key=SYNTHETIC_QUERY#SYNTHETIC_FRAGMENT";
    const fetchProbe = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error(`SYNTHETIC_CAUSE ${endpoint}`));
    try {
      const result = await httpProbeOnce(endpoint);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("SYNTHETIC_");
      expect(JSON.stringify(result)).not.toContain(endpoint);
    } finally {
      fetchProbe.mockRestore();
    }
  });
}

function caseStep0005(): void {
  it("reports a 200 as ok", async () => {
    const port = await listen((_req, res) => res.end("ok"));
    await expect(httpProbeOnce(`http://127.0.0.1:${String(port)}/`)).resolves.toEqual({
      ok: true,
      detail: "HTTP 200",
    });
  });
  it("does not follow a redirect (redirect: error)", async () => {
    const port = await listen((_req, res) => {
      res.writeHead(302, { location: "/elsewhere" });
      res.end();
    });
    await expect(httpProbeOnce(`http://127.0.0.1:${String(port)}/`)).resolves.toMatchObject({
      ok: false,
    });
  });
}

function caseStep0006(): void {
  it("gives up on a server that never answers", async () => {
    const port = await listen(() => {
      // Never respond: only the probe deadline ends the request.
    });
    await expect(httpProbeOnce(`http://127.0.0.1:${String(port)}/`, 50)).resolves.toMatchObject({
      ok: false,
    });
  });
  it("reports a closed port as not ok", async () => {
    const port = await listen((_req, res) => res.end());
    await new Promise((done) => servers.pop()?.close(done));
    await expect(httpProbeOnce(`http://127.0.0.1:${String(port)}/`)).resolves.toMatchObject({
      ok: false,
    });
  });
}

function caseStep0001(
  probe: (
    cmd: string,
    args: readonly string[],
    cwd?: string,
  ) => Promise<import("../preflight/preflight.js").ExecProbe>,
): void {
  it("reports a missing command as not-found", async () => {
    await expect(probe("codescan-no-such-tool", [], tmpdir())).resolves.toEqual({
      ok: false,
      reason: "not-found",
      detail: "codescan-no-such-tool not found",
    });
  });
  it("reports a non-zero exit as failed", async () => {
    await expect(
      probe(process.execPath, ["-e", "process.exit(3)"], tmpdir()),
    ).resolves.toMatchObject({ ok: false, reason: "failed" });
  });
  it("kills a probe that outlives its deadline and reports failed", async () => {
    const slow = execProbe({ PATH: "" }, 50);
    await expect(
      slow(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], tmpdir()),
    ).resolves.toMatchObject({ ok: false, reason: "failed" });
  });
}

function caseStep0002(
  probe: (
    cmd: string,
    args: readonly string[],
    cwd?: string,
  ) => Promise<import("../preflight/preflight.js").ExecProbe>,
): void {
  it("caps the failure detail so a noisy stderr cannot flood a message", async () => {
    const result = await probe(
      process.execPath,
      ["-e", "process.stderr.write('x'.repeat(5000)); process.exit(1)"],
      tmpdir(),
    );
    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect((result as { detail: string }).detail.length).toBeLessThanOrEqual(300);
  });
  it("SIGKILLs a probe that ignores SIGTERM at its deadline", async () => {
    const stubborn = execProbe({ PATH: "" }, 150);
    const started = Date.now();
    const result = await stubborn(
      process.execPath,
      ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 3000)"],
      tmpdir(),
    );
    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect(Date.now() - started).toBeLessThan(1000);
  }, 10_000);
}

function caseStep0003(
  probe: (
    cmd: string,
    args: readonly string[],
    cwd?: string,
  ) => Promise<import("../preflight/preflight.js").ExecProbe>,
): void {
  it("reports a zero exit as ok", async () => {
    await expect(probe(process.execPath, ["-e", ""], tmpdir())).resolves.toEqual({ ok: true });
  });
}
