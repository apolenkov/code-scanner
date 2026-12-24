import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { TEST_PI_PROVIDER } from "../pi-provider.fixture.js";
import type { EndpointPin } from "./pi-endpoint-pin.js";
import { probeEndpointPin } from "./pi-endpoint-pin.js";

const reasonOf = (pin: EndpointPin): string => (pin.ok ? "" : pin.reason);

const profile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "pin-profile-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true });
  });
  writeFileSync(
    join(dir, "settings.json"),
    JSON.stringify({ defaultProvider: "provider", defaultModel: "model" }),
  );
  writeFileSync(
    join(dir, "models.json"),
    JSON.stringify({
      providers: {
        provider: {
          baseUrl: "https://llm.example.invalid/v1",
          models: [{ id: "model" }],
        },
      },
    }),
  );
  return dir;
};

const reply = (body: Record<string, unknown>, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers });

const GOOD_BODY = { model: "m/one", system_fingerprint: "vllm-1+tp4-abc" };
const GOOD_HEADERS = { "x-litellm-model-id": "dep0123" };
const ENV = { TEST_PI_API_KEY: "test-key" };

const missingModelTest = (): void => {
  it.each([undefined, null, 42, ""])(
    "fails closed without a reported model (%s)",
    async (model) => {
      const pin = await probeEndpointPin({
        profileDir: profile(),
        provider: TEST_PI_PROVIDER,
        env: ENV,
        fetchImpl: () => Promise.resolve(reply({ ...GOOD_BODY, model }, GOOD_HEADERS)),
      });
      expect(pin.ok).toBe(false);
      expect(reasonOf(pin)).toContain("model");
      expect(reasonOf(pin)).not.toContain("m/one");
    },
  );
};

const pinTest = (): void => {
  it("pins model id and fingerprint+route after two agreeing probes", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(reply(GOOD_BODY, GOOD_HEADERS)));
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl,
    });
    expect(pin).toEqual({
      ok: true,
      modelRevision: "m/one",
      routeFingerprint: "vllm-1+tp4-abc+dep0123",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://llm.example.invalid/v1/chat/completions");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "test/model-1",
      max_tokens: 1,
      temperature: 0,
    });
  });
};

const disagreeTest = (): void => {
  it("fails closed when the two probes disagree (load-balanced pool)", async () => {
    const route = vi.fn<() => string>().mockReturnValueOnce("dep1").mockReturnValue("dep2");
    const fetchImpl = vi.fn(() =>
      Promise.resolve(reply(GOOD_BODY, { "x-litellm-model-id": route() })),
    );
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl,
    });
    expect(pin.ok).toBe(false);
    expect(reasonOf(pin)).toContain("load");
  });
};

const missingHeaderCases = [
  [{ model: "m/one" }, GOOD_HEADERS, "system_fingerprint"],
  [{ ...GOOD_BODY, system_fingerprint: null }, GOOD_HEADERS, "system_fingerprint"],
  [GOOD_BODY, {}, "x-litellm-model-id"],
] as const;

const missingHeaderTest = (): void => {
  it("fails closed without a system fingerprint or route header", async () => {
    await missingHeaderCases.reduce(
      (previous, [body, headers, word]) =>
        previous.then(async () => {
          const pin = await probeEndpointPin({
            profileDir: profile(),
            provider: TEST_PI_PROVIDER,
            env: ENV,
            fetchImpl: () => Promise.resolve(reply(body, headers)),
          });
          expect(pin.ok).toBe(false);
          expect(reasonOf(pin)).toContain(word);
        }),
      Promise.resolve(),
    );
  });
};

const retryTest = (): void => {
  it("retries a request that failed once, before giving up", async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockImplementation(() => Promise.resolve(reply(GOOD_BODY, GOOD_HEADERS)));
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl,
    });
    expect(pin.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
};

const failureModesTest = (): void => {
  it("fails closed on a request error, a bad status and a missing key", async () => {
    const dir = profile();
    const failing = await probeEndpointPin({
      profileDir: dir,
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl: () => Promise.reject(new Error("connect ECONNREFUSED")),
    });
    expect(failing.ok).toBe(false);
    const denied = await probeEndpointPin({
      profileDir: dir,
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl: () => Promise.resolve(new Response("{}", { status: 401 })),
    });
    expect(denied.ok).toBe(false);
    const noKey = await probeEndpointPin({
      profileDir: dir,
      provider: TEST_PI_PROVIDER,
      env: {},
      fetchImpl: () => Promise.resolve(reply(GOOD_BODY, GOOD_HEADERS)),
    });
    expect(reasonOf(noKey)).toContain("TEST_PI_API_KEY");
  });
};

const tooLargeTest = (): void => {
  it("fails closed with a fixed reason on a body over the size cap", async () => {
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl: () =>
        Promise.resolve(reply({ ...GOOD_BODY, padding: "x".repeat(1024 * 1024) }, GOOD_HEADERS)),
    });
    expect(pin.ok).toBe(false);
    const reason = reasonOf(pin);
    expect(reason).toContain("too large");
    ["m/one", "vllm-1", "dep0123", "test-key", "xxxx"].forEach((leaked) => {
      expect(reason).not.toContain(leaked);
    });
  });
};

const refusedBodyTest = (): void => {
  it("releases the body of a refused response", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl: () => Promise.resolve(new Response(body, { status: 503 })),
    });
    expect(reasonOf(pin)).toContain("refused");
    expect(cancel).toHaveBeenCalled();
  });
};

const mutableAliasTest = (): void => {
  it.each([
    ["latest", "dep0123"],
    ["vllm-1", "unknown"],
  ])("refuses a mutable alias in the reported route: %s %s", async (fingerprint, route) => {
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl: () =>
        Promise.resolve(
          reply(
            { ...GOOD_BODY, system_fingerprint: fingerprint },
            { ...GOOD_HEADERS, "x-litellm-model-id": route },
          ),
        ),
    });
    expect(reasonOf(pin)).toContain("cannot serve as a pin");
  });
};

const noLeakTest = (): void => {
  it("never puts a reported value, the key or the url into a failure reason", async () => {
    const pin = await probeEndpointPin({
      profileDir: profile(),
      provider: TEST_PI_PROVIDER,
      env: ENV,
      fetchImpl: () =>
        Promise.resolve(
          reply({ model: "latest", system_fingerprint: "fp secret value" }, GOOD_HEADERS),
        ),
    });
    expect(pin.ok).toBe(false);
    const reason = reasonOf(pin);
    ["test-key", "llm.example", "secret value", "latest"].forEach((leaked) => {
      expect(reason).not.toContain(leaked);
    });
  });
};

describe("probeEndpointPin", () => {
  missingModelTest();
  pinTest();
  disagreeTest();
  missingHeaderTest();
  retryTest();
  failureModesTest();
  tooLargeTest();
  refusedBodyTest();
  mutableAliasTest();
  noLeakTest();
});
