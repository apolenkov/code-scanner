import type { CacheStore, StoredDetectorResult } from "@codescan/core";
import type { EndpointPin } from "@codescan/detectors";
import { expect, it, vi } from "vitest";

import { piPreflightFields } from "../preflight/preflight-pi.js";
import type { Io } from "../process/io.js";
import type { PinCheck, ResolvedInput } from "../scan-command/scan-input.js";
import { createMutableArray, type MutableArray } from "../state/mutable-collections.js";
import { pinnedCacheOf, piPinSourceNote, resolveEndpointPin } from "./endpoint-resolve.js";
import { TEST_PI_PROVIDER } from "./provider.fixture.js";

const PINS = { modelRevision: "m/one", routeFingerprint: "fp+route" };
const RESULT = { findings: [] } as unknown as StoredDetectorResult;

const inputOf = (pi: unknown, streams: readonly string[] = ["pi"]): ResolvedInput =>
  ({
    config: {
      streams,
      customDetectors: [],
      piProvider: TEST_PI_PROVIDER,
      ...(pi === undefined ? {} : { pi }),
    },
  }) as unknown as ResolvedInput;

const ioOf = (): Io & { readonly lines: MutableArray<string> } => {
  const lines = createMutableArray<string>();
  return {
    lines,
    out: () => undefined,
    err: (chunk) => {
      lines.push(chunk);
    },
    env: {},
    isTty: false,
  };
};

const ok = (over: Partial<typeof PINS> = {}): EndpointPin => ({
  ok: true,
  ...PINS,
  ...over,
});

const innerOf = () => ({
  get: vi.fn<CacheStore["get"]>(),
  set: vi.fn<CacheStore["set"]>(),
  flush: vi.fn<CacheStore["flush"]>(),
});

const settleCache = async (verdict: PinCheck, io: ReturnType<typeof ioOf>): Promise<void> => {
  const inner = innerOf();
  const pinned = pinnedCacheOf(() => Promise.resolve(verdict), inner);
  pinned?.cache.set("k", RESULT);
  await pinned?.settle(io);
  expect(inner.set).not.toHaveBeenCalled();
};

it.each([
  { ...PINS, modelRevision: "latest" },
  { ...PINS, routeFingerprint: "unknown" },
])("does not name a mutable alias as a pin source: %o", async (pi) => {
  const resolved = await resolveEndpointPin(inputOf(pi), ioOf(), vi.fn());
  expect(resolved.piPinSource).toBeUndefined();
  expect(piPreflightFields(resolved.config).piPinned).toBe(false);
});

it("leaves a config without pinFromEndpoint alone, naming manual pins as the source", async () => {
  const probe = vi.fn();
  const none = inputOf(undefined);
  expect(await resolveEndpointPin(none, ioOf(), probe)).toBe(none);
  const manual = await resolveEndpointPin(inputOf(PINS), ioOf(), probe);
  expect(manual.piPinSource).toBe("config");
  expect(manual.config.pi).toEqual(PINS);
  expect(probe).not.toHaveBeenCalled();
});

it("replaces the section with the reported pins and sets a guard", async () => {
  const probe = vi.fn(() => Promise.resolve(ok()));
  const resolved = await resolveEndpointPin(inputOf({ pinFromEndpoint: true }), ioOf(), probe);
  expect(resolved.config.pi).toEqual(PINS);
  expect(resolved.piPinSource).toBe("endpoint");
  expect(await resolved.piPinGuard?.()).toBe("same");
  probe.mockResolvedValueOnce(ok({ routeFingerprint: "fp+other" }));
  expect(await resolved.piPinGuard?.()).toBe("changed");
  probe.mockResolvedValueOnce({
    ok: false,
    reason: "two probes disagreed — the endpoint balances the load, pin manually",
  });
  expect(await resolved.piPinGuard?.()).toEqual({
    unconfirmed: "two probes disagreed — the endpoint balances the load, pin manually",
  });
});

it("runs unpinned with one reason line when the endpoint gives no stable pin", async () => {
  const io = ioOf();
  const resolved = await resolveEndpointPin(inputOf({ pinFromEndpoint: true }), io, () =>
    Promise.resolve({
      ok: false,
      reason: "the endpoint did not report system_fingerprint",
    }),
  );
  expect(resolved.config.pi).toBeUndefined();
  expect(resolved.piPinGuard).toBeUndefined();
  expect(io.lines).toEqual([
    "pi pin: the endpoint did not report system_fingerprint; pi results are not reused between runs\n",
  ]);
});

it.each(["AGW_API_KEY", "CODESCAN_BASELINE_KEY"])(
  "does not probe with the foreign credential %s as the key",
  async (apiKeyEnv) => {
    const probe = vi.fn();
    const input = inputOf({ pinFromEndpoint: true });
    const resolved = await resolveEndpointPin(
      {
        ...input,
        config: {
          ...input.config,
          piProvider: { ...TEST_PI_PROVIDER, apiKeyEnv },
          customDetectors: [],
        },
      },
      ioOf(),
      probe,
    );
    expect(resolved.config.pi).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
  },
);

it("does not probe with a custom detector's header variable as the key", async () => {
  const probe = vi.fn();
  const input = inputOf({ pinFromEndpoint: true });
  const resolved = await resolveEndpointPin(
    {
      ...input,
      config: {
        ...input.config,
        customDetectors: [
          {
            id: "own",
            kind: "http",
            endpoint: "https://own.example.invalid/scan",
            kindMap: { "*": "other" },
            headersEnv: { Authorization: TEST_PI_PROVIDER.apiKeyEnv },
          },
        ],
      },
    } as unknown as ResolvedInput,
    ioOf(),
    probe,
  );
  expect(resolved.config.pi).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
});

it("does not probe when the pi stream is off", async () => {
  const probe = vi.fn();
  const resolved = await resolveEndpointPin(
    inputOf({ pinFromEndpoint: true }, ["oss"]),
    ioOf(),
    probe,
  );
  expect(resolved.config.pi).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
});

it("pinnedCacheOf is absent for a run whose pins did not come from the endpoint", () => {
  expect(pinnedCacheOf(undefined, innerOf())).toBeUndefined();
});

it("pinnedCacheOf commits the held results when the endpoint is still the same deployment", async () => {
  const inner = innerOf();
  const io = ioOf();
  const pinned = pinnedCacheOf(() => Promise.resolve("same"), inner);
  pinned?.cache.set("k", RESULT);
  expect(inner.set).not.toHaveBeenCalled();
  await pinned?.settle(io);
  expect(inner.set).toHaveBeenCalledWith("k", RESULT);
  expect(inner.flush).toHaveBeenCalledTimes(1);
  expect(io.lines).toEqual([]);
});

it("pinnedCacheOf drops them and names another deployment when the endpoint changed", async () => {
  const io = ioOf();
  await settleCache("changed", io);
  expect(io.lines).toHaveLength(1);
  expect(io.lines[0]).toContain("another deployment");
  expect(io.lines[0]).toContain("not cached");
  expect(io.lines[0]).not.toContain(PINS.modelRevision);
});

it("pinnedCacheOf drops them and names the reason when the endpoint did not confirm", async () => {
  const reason = "the endpoint probe request failed";
  const io = ioOf();
  await settleCache({ unconfirmed: reason }, io);
  expect(io.lines).toHaveLength(1);
  expect(io.lines[0]).toContain("did not confirm");
  expect(io.lines[0]).toContain(reason);
  expect(io.lines[0]).toContain("not cached");
  expect(io.lines[0]).not.toContain(PINS.modelRevision);
});

it("piPinSourceNote names the source, never a value, and only when pi runs with pins", () => {
  const withSource = (
    source: "endpoint" | "config" | undefined,
    streams: readonly string[] = ["pi"],
  ): ResolvedInput =>
    ({
      config: { streams },
      ...(source === undefined ? {} : { piPinSource: source }),
    }) as unknown as ResolvedInput;
  expect(piPinSourceNote(withSource("endpoint"))).toContain("from endpoint");
  expect(piPinSourceNote(withSource("config"))).toContain("from --config");
  expect(piPinSourceNote(withSource(undefined))).toBeUndefined();
  expect(piPinSourceNote(withSource("endpoint", ["oss"]))).toBeUndefined();
});
