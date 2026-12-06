import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchOssPins,
  OSS_PINS,
  type OssPin,
  pinUrl,
  writeOssLayer,
} from "./fetch-oss.js";

const PAYLOAD = new TextEncoder().encode("synthetic oss payload\n");

const pinFor = (
  bytes: Uint8Array,
  overrides: Partial<OssPin> = {},
): OssPin => ({
  repo: "example/repo",
  commit: "0123456789abcdef0123456789abcdef01234567",
  path: "src/file.js",
  target: "ts/oss-file.js",
  language: "ts",
  license: "MIT",
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
  ...overrides,
});

const stubFetch = (respond: () => Response) => {
  const stub = vi.fn((_input: unknown, _init?: unknown) =>
    Promise.resolve(respond()),
  );
  vi.stubGlobal("fetch", stub);
  return stub;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OSS pins", () => {
  it("stays within the MIT / Apache-2.0 allowlist with unique targets", () => {
    expect(OSS_PINS.length).toBeGreaterThan(0);
    const targets = new Set<string>();
    for (const pin of OSS_PINS) {
      expect(["MIT", "Apache-2.0"]).toContain(pin.license);
      expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(targets.has(pin.target)).toBe(false);
      targets.add(pin.target);
      expect(pinUrl(pin)).toBe(
        `https://raw.githubusercontent.com/${pin.repo}/${pin.commit}/${pin.path}`,
      );
    }
  });

  it("writes verified bytes into the scanned tree (never this repo)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "oss-layer-"));
    try {
      const first = OSS_PINS[0];
      if (first === undefined) throw new Error("OSS pins are empty");
      const bytes = new TextEncoder().encode("console.log(1);\n");
      const layer = await writeOssLayer(dir, [{ pin: first, bytes }]);
      expect(layer.files).toHaveLength(1);
      const relative = layer.files[0]?.path;
      expect(relative).toBe(first.target);
      if (relative === undefined) throw new Error("layer file missing");
      expect(await readFile(join(dir, relative), "utf8")).toBe(
        "console.log(1);\n",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("fetchOssPins", () => {
  it("returns verified bytes for pinned URLs and follows redirects", async () => {
    const stub = stubFetch(() => new Response(PAYLOAD));
    const pin = pinFor(PAYLOAD);
    const out = await fetchOssPins([pin], 1000);
    expect(out).toHaveLength(1);
    expect(out[0]?.pin).toBe(pin);
    expect(Buffer.from(out[0]?.bytes ?? []).toString()).toBe(
      "synthetic oss payload\n",
    );
    expect(stub.mock.calls[0]?.[0]).toBe(pinUrl(pin));
    expect(stub.mock.calls[0]?.[1]).toMatchObject({ redirect: "follow" });
  });

  it("fails on a non-2xx answer", async () => {
    stubFetch(() => new Response("nope", { status: 404 }));
    await expect(fetchOssPins([pinFor(PAYLOAD)])).rejects.toThrow(
      /OSS fetch failed: .*HTTP 404/,
    );
  });

  it.each([
    ["size", { bytes: PAYLOAD.length + 1 }],
    ["digest", { sha256: "0".repeat(64) }],
  ])("rejects a %s mismatch with a short commit", async (_name, override) => {
    stubFetch(() => new Response(PAYLOAD));
    await expect(fetchOssPins([pinFor(PAYLOAD, override)])).rejects.toThrow(
      "OSS pin mismatch: example/repo@0123456 src/file.js",
    );
  });

  it("checks the built-in pins by default and stops at the first failure", async () => {
    const stub = stubFetch(() => new Response("gone", { status: 503 }));
    await expect(fetchOssPins()).rejects.toThrow(/HTTP 503/);
    expect(stub).toHaveBeenCalledTimes(1);
    const first = OSS_PINS[0];
    if (first === undefined) throw new Error("OSS pins are empty");
    expect(stub.mock.calls[0]?.[0]).toBe(pinUrl(first));
  });
});

describe("writeOssLayer digests", () => {
  it("records the digest of the written bytes in nested targets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "oss-layer-digest-"));
    try {
      const pin = pinFor(PAYLOAD, { target: "deep/er/oss-file.js" });
      const layer = await writeOssLayer(dir, [{ pin, bytes: PAYLOAD }]);
      expect(layer.files).toEqual([
        { path: "deep/er/oss-file.js", sha256: pin.sha256 },
      ]);
      expect(await readFile(join(dir, "deep/er/oss-file.js"))).toEqual(
        Buffer.from(PAYLOAD),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
