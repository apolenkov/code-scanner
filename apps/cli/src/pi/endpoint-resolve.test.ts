import type { CacheStore, StoredDetectorResult } from "@codescan/core";
import type { EndpointPin } from "@codescan/detectors";
import { describe, expect, it, vi } from "vitest";

import type { Io } from "../exit-code/io.js";
import type { ResolvedInput } from "../scan-command/scan-input.js";
import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import { createMutableArray, type MutableArray } from "../ui/lifecycle/mutable-collections.js";
import { pinnedCacheOf, piPinSourceNote, resolveEndpointPin } from "./endpoint-resolve.js";
import { TEST_PI_PROVIDER } from "./provider.fixture.js";

const PINS = { modelRevision: "m/one", routeFingerprint: "fp+route" };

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

describe("resolveEndpointPin", () => {
  caseStep0001();
  caseStep0003();
  caseStep0006();
  caseStep0007();
  caseStep0008();
});

describe("pinnedCacheOf", () => {
  const innerOf = caseSetup0003();
  const RESULT = { findings: [] } as unknown as StoredDetectorResult;
  caseStep0004(innerOf, RESULT);
  caseStep0005(innerOf, RESULT);
});

describe("piPinSourceNote", () => {
  it("names the source, never a value, and only when pi runs with pins", () => {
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
});

function caseSetup0003(): () => {
  get: import("vitest").Mock<(key: string) => StoredDetectorResult | undefined>;
  set: import("vitest").Mock<(key: string, result: StoredDetectorResult) => void>;
  flush: import("vitest").Mock<() => Promise<void>>;
} {
  return () => ({
    get: vi.fn<CacheStore["get"]>(),
    set: vi.fn<CacheStore["set"]>(),
    flush: vi.fn<CacheStore["flush"]>(),
  });
}

function caseStep0004(
  innerOf: () => {
    get: import("vitest").Mock<(key: string) => StoredDetectorResult | undefined>;
    set: import("vitest").Mock<(key: string, result: StoredDetectorResult) => void>;
    flush: import("vitest").Mock<() => Promise<void>>;
  },
  RESULT: StoredDetectorResult,
): void {
  it("is absent for a run whose pins did not come from the endpoint", () => {
    expect(pinnedCacheOf(undefined, innerOf())).toBeUndefined();
  });
  it("commits the held results when the endpoint is still the same deployment", async () => {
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
}

function caseStep0005(
  innerOf: () => {
    get: import("vitest").Mock<(key: string) => StoredDetectorResult | undefined>;
    set: import("vitest").Mock<(key: string, result: StoredDetectorResult) => void>;
    flush: import("vitest").Mock<() => Promise<void>>;
  },
  RESULT: StoredDetectorResult,
): void {
  it("drops them and says which way when it changed or did not answer", async () => {
    const reason = "the endpoint probe request failed";
    await splitStep0001(reason, innerOf, RESULT);
  });
}

async function caseSetup0001(
  input: ResolvedInput,
  probe: import("vitest").Mock<
    import("../../../../node_modules/vitest/dist/chunks/config.d.QBNYCgFU.js").v
  >,
): Promise<ResolvedInput> {
  return await resolveEndpointPin(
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
}

function caseStep0002(
  resolved: ResolvedInput,
  probe: import("vitest").Mock<
    import("../../../../node_modules/vitest/dist/chunks/config.d.QBNYCgFU.js").v
  >,
): void {
  expect(resolved.config.pi).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
}

function caseStep0001(): void {
  it("leaves a config without pinFromEndpoint alone, naming manual pins as the source", async () => {
    const probe = vi.fn();
    const none = inputOf(undefined);
    expect(await resolveEndpointPin(none, ioOf(), probe)).toBe(none);
    const manual = await resolveEndpointPin(inputOf(PINS), ioOf(), probe);
    expect(manual.piPinSource).toBe("config");
    expect(manual.config.pi).toEqual(PINS);
    expect(probe).not.toHaveBeenCalled();
  });
}

function caseStep0003(): void {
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
}

function caseStep0006(): void {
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
}

function caseStep0007(): void {
  it("does not probe with another stream's credential as the key", async () => {
    const probe = vi.fn();
    const input = inputOf({ pinFromEndpoint: true });
    const resolved = await resolveEndpointPin(
      {
        ...input,
        config: {
          ...input.config,
          piProvider: { ...TEST_PI_PROVIDER, apiKeyEnv: "AGW_API_KEY" },
          customDetectors: [],
        },
      },
      ioOf(),
      probe,
    );
    expect(resolved.config.pi).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
  });
}

function caseStep0008(): void {
  it("does not probe with a custom detector's header variable as the key", async () => {
    const probe = vi.fn();
    const input = inputOf({ pinFromEndpoint: true });
    const resolved = await caseSetup0001(input, probe);
    caseStep0002(resolved, probe);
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
}

async function splitStep0001(
  reason: "the endpoint probe request failed",
  innerOf: () => {
    get: import("vitest").Mock<(key: string) => StoredDetectorResult | undefined>;
    set: import("vitest").Mock<(key: string, result: StoredDetectorResult) => void>;
    flush: import("vitest").Mock<() => Promise<void>>;
  },
  RESULT: StoredDetectorResult,
): Promise<void> {
  await forEachSequential(
    [
      ["changed", ["another deployment"]],
      [{ unconfirmed: reason }, ["did not confirm", reason]],
    ] as const,
    async ([verdict, words]) => {
      const inner = innerOf();
      const io = ioOf();
      const pinned = pinnedCacheOf(() => Promise.resolve(verdict), inner);
      pinned?.cache.set("k", RESULT);
      await pinned?.settle(io);
      expect(inner.set).not.toHaveBeenCalled();
      expect(io.lines).toHaveLength(1);
      words.forEach((word) => {
        expect(io.lines[0]).toContain(word);
      });
      expect(io.lines[0]).toContain("not cached");
      expect(io.lines[0]).not.toContain(PINS.modelRevision);
    },
  );
}
