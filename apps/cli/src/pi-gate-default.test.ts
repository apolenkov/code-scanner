// The gate default-on decision table (spec pi-classifier-gate
// "autodetection"): an address alone does not enable the gate — the
// service must answer and an implicit address must carry a pinned
// revision. Every rule keeps scanning fail-open.

import type { ResolvedPiGateConfig } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { resolvePiGateDefault } from "./pi-gate-default.js";
import type { PiGateProbeResult } from "./pi-gate-probe.js";

const GATE_URL = "http://127.0.0.1:8009";

const gate = (
  overrides: Partial<ResolvedPiGateConfig> = {},
): ResolvedPiGateConfig => ({
  url: GATE_URL,
  model: "kev-latest",
  threshold: 0.2,
  timeoutMs: 30_000,
  ...overrides,
});

const PIN = {
  modelRevision: "6cfce5c2",
  routeFingerprint: "jaredpalmer/kev-4b",
} as const;

const PINNED_GATE = gate(PIN);

const up = (
  run = `${PIN.routeFingerprint}@${PIN.modelRevision}`,
): PiGateProbeResult => ({
  status: "up",
  models: [{ name: "kev-latest", run }],
});

const probeRecording = (result: PiGateProbeResult) => {
  const calls: string[] = [];
  return {
    calls,
    probe: (base: string): Promise<PiGateProbeResult> => {
      calls.push(base);
      return Promise.resolve(result);
    },
  };
};

const baseInput = (overrides = {}) => ({
  flags: {},
  file: undefined,
  resolved: undefined as ResolvedPiGateConfig | undefined,
  envUrl: undefined as string | undefined,
  env: {},
  streams: ["pi"] as readonly string[],
  ...overrides,
});

describe("resolvePiGateDefault — enablement", () => {
  it("is off without any address and never probes", async () => {
    const { calls, probe } = probeRecording(up());
    const result = await resolvePiGateDefault(baseInput({ probe }));
    expect(result.piGate).toBeUndefined();
    expect(result.status).toEqual({ enabled: false, reason: "no-address" });
    expect(result.notices).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("is off when the run excludes the pi stream", async () => {
    const { calls, probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        resolved: PINNED_GATE,
        file: { piGate: { url: GATE_URL, ...PIN } },
        streams: ["oss"],
        probe,
      }),
    );
    expect(result.status.reason).toBe("no-pi");
    expect(calls).toEqual([]);
  });

  it("rejects every opt-out without probing", async () => {
    for (const input of [
      baseInput({ flags: { noPiGate: true }, resolved: PINNED_GATE }),
      baseInput({
        file: { piGate: false },
        envUrl: GATE_URL,
        resolved: undefined,
      }),
      baseInput({ file: { piGate: false }, resolved: undefined }),
    ]) {
      const { calls, probe } = probeRecording(up());
      const result = await resolvePiGateDefault({ ...input, probe });
      expect(result.status.reason).toBe("opt-out");
      expect(result.piGate).toBeUndefined();
      expect(calls).toEqual([]);
    }
  });
});

describe("resolvePiGateDefault — pin rule", () => {
  it("keeps an implicit (env) address off when no revision is pinned", async () => {
    const { calls, probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        envUrl: GATE_URL,
        resolved: gate(),
        probe,
      }),
    );
    expect(result.piGate).toBeUndefined();
    expect(result.status.reason).toBe("unpinned");
    expect(result.status.model).toBe("kev-latest");
    expect(result.notices).toHaveLength(1);
    expect(result.notices[0]).toContain("CODE_SCANNER_PI_GATE_URL");
    expect(calls).toEqual([]);
  });

  it("keeps an implicit (config) address off when no revision is pinned", async () => {
    const result = await resolvePiGateDefault(
      baseInput({
        file: { piGate: { url: GATE_URL } },
        resolved: gate(),
      }),
    );
    expect(result.status.reason).toBe("unpinned");
    expect(result.notices[0]).toContain("config");
  });

  it("treats mutable aliases as no pin", async () => {
    for (const alias of ["latest", "kev-latest", "unknown"]) {
      const result = await resolvePiGateDefault(
        baseInput({
          envUrl: GATE_URL,
          resolved: gate({ modelRevision: alias, routeFingerprint: "r1" }),
          file: {
            piGate: {
              url: GATE_URL,
              modelRevision: alias,
              routeFingerprint: "r1",
            },
          },
        }),
      );
      expect(result.status.reason, alias).toBe("unpinned");
    }
  });

  it("lets an explicit --pi-gate-url run unpinned with a warning", async () => {
    const { probe } = probeRecording(up("some-repo@some-rev"));
    const result = await resolvePiGateDefault(
      baseInput({
        flags: { piGateUrl: GATE_URL },
        resolved: gate(),
        probe,
      }),
    );
    expect(result.piGate).toEqual(gate());
    expect(result.status.enabled).toBe(true);
    // Without an operator pin nothing the service serves is attested.
    expect(result.status.revision).toBe("<unattested>");
    expect(result.notices).toHaveLength(1);
    expect(result.notices[0]).toContain("without a pinned revision");
  });

  it("never reports an unattested served run verbatim", async () => {
    const token = "CORP-SYNTHETIC-TOKEN-7f3a9d";
    const { probe } = probeRecording(up(`route@rev Bearer ${token}`));
    const result = await resolvePiGateDefault(
      baseInput({ flags: { piGateUrl: GATE_URL }, resolved: gate(), probe }),
    );
    // The card's `run` is network input: anything outside the pin syntax
    // collapses to the marker and the token never reaches status, notices
    // or any artifact the resolution feeds (report, history, cache).
    expect(result.status.enabled).toBe(true);
    expect(result.status.revision).toBe("<unattested>");
    expect(JSON.stringify(result)).not.toContain(token);
  });
});

describe("resolvePiGateDefault — served run never leaks", () => {
  it.each([
    ["a bare token", "CORPSYNTHETICTOKEN7f3a9d"],
    ["a token behind a route", "route@CORPSYNTHETICTOKEN7f3a9d"],
  ])("does not report %s served as run without a pin", async (_label, run) => {
    const { probe } = probeRecording(up(run));
    const result = await resolvePiGateDefault(
      baseInput({ flags: { piGateUrl: GATE_URL }, resolved: gate(), probe }),
    );
    expect(result.status.enabled).toBe(true);
    expect(result.status.revision).toBe("<unattested>");
    expect(JSON.stringify(result)).not.toContain("CORPSYNTHETICTOKEN7f3a9d");
  });
});

describe("resolvePiGateDefault — env pin", () => {
  const ENV_PIN = {
    CODE_SCANNER_PI_GATE_REVISION: PIN.modelRevision,
    CODE_SCANNER_PI_GATE_ROUTE: PIN.routeFingerprint,
  };

  it("enables an implicit env address pinned by the env pair", async () => {
    const { calls, probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({ envUrl: GATE_URL, resolved: gate(), env: ENV_PIN, probe }),
    );
    // The env pin enters the run's gate config — the request identity
    // covers it exactly like a config pin.
    expect(result.piGate).toEqual(gate(PIN));
    expect(result.status).toEqual({
      enabled: true,
      reason: "enabled",
      model: "kev-latest",
      threshold: 0.2,
      revision: PIN.modelRevision,
    });
    expect(result.notices).toEqual([]);
    expect(calls).toEqual([GATE_URL]);
  });

  it("pins an explicit flag address through the env pair", async () => {
    const { probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        flags: { piGateUrl: GATE_URL },
        resolved: gate(),
        env: ENV_PIN,
        probe,
      }),
    );
    expect(result.piGate).toEqual(gate(PIN));
    expect(result.status.enabled).toBe(true);
    expect(result.status.revision).toBe(PIN.modelRevision);
    expect(result.notices).toEqual([]);
  });

  it("keeps the gate off with one notice when only half the env pin is set", async () => {
    for (const env of [
      { CODE_SCANNER_PI_GATE_REVISION: PIN.modelRevision },
      { CODE_SCANNER_PI_GATE_ROUTE: PIN.routeFingerprint },
    ]) {
      const { calls, probe } = probeRecording(up());
      const result = await resolvePiGateDefault(
        baseInput({ envUrl: GATE_URL, resolved: gate(), env, probe }),
      );
      expect(result.piGate).toBeUndefined();
      expect(result.status.reason).toBe("unpinned");
      expect(result.notices).toHaveLength(1);
      expect(result.notices[0]).toContain("CODE_SCANNER_PI_GATE_REVISION");
      expect(result.notices[0]).toContain("CODE_SCANNER_PI_GATE_ROUTE");
      expect(calls).toEqual([]);
    }
  });

  it("treats mutable aliases and bad syntax in the env pair as no pin", async () => {
    for (const env of [
      { ...ENV_PIN, CODE_SCANNER_PI_GATE_REVISION: "latest" },
      { ...ENV_PIN, CODE_SCANNER_PI_GATE_ROUTE: "kev-latest" },
      { ...ENV_PIN, CODE_SCANNER_PI_GATE_REVISION: "bad pin" },
    ]) {
      const result = await resolvePiGateDefault(
        baseInput({ envUrl: GATE_URL, resolved: gate(), env }),
      );
      expect(result.status.reason).toBe("unpinned");
      // The notice must name the env pair — a generic unpinned warning
      // would not tell the operator why their pin was refused.
      expect(result.notices[0]).toContain("CODE_SCANNER_PI_GATE_REVISION");
      expect(result.notices[0]).toContain("CODE_SCANNER_PI_GATE_ROUTE");
    }
  });

  it("prefers the config pin and warns once when the env pair diverges", async () => {
    const configPin = {
      modelRevision: "rev-cfg",
      routeFingerprint: "route-cfg",
    };
    const { probe } = probeRecording(up("route-cfg@rev-cfg"));
    const result = await resolvePiGateDefault(
      baseInput({
        envUrl: GATE_URL,
        resolved: gate(configPin),
        file: { piGate: { url: GATE_URL, ...configPin } },
        env: ENV_PIN,
        probe,
      }),
    );
    expect(result.status.enabled).toBe(true);
    expect(result.status.revision).toBe("rev-cfg");
    expect(result.piGate?.modelRevision).toBe("rev-cfg");
    expect(result.notices).toHaveLength(1);
    expect(result.notices[0]).toContain("config");
  });

  it("stays silent when config and env pins agree", async () => {
    const { probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        envUrl: GATE_URL,
        resolved: PINNED_GATE,
        file: { piGate: { url: GATE_URL, ...PIN } },
        env: ENV_PIN,
        probe,
      }),
    );
    expect(result.status.enabled).toBe(true);
    expect(result.notices).toEqual([]);
  });

  it("ignores the env pin under --no-pi-gate", async () => {
    const { calls, probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        flags: { noPiGate: true },
        resolved: PINNED_GATE,
        env: ENV_PIN,
        probe,
      }),
    );
    expect(result.status.reason).toBe("opt-out");
    expect(result.piGate).toBeUndefined();
    expect(result.notices).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("warns about an ignored env-pin half under an explicit flag address", async () => {
    const { probe } = probeRecording(up("some-repo@some-rev"));
    const result = await resolvePiGateDefault(
      baseInput({
        flags: { piGateUrl: GATE_URL },
        resolved: gate(),
        env: { CODE_SCANNER_PI_GATE_REVISION: PIN.modelRevision },
        probe,
      }),
    );
    expect(result.status.enabled).toBe(true);
    expect(result.status.revision).toBe("<unattested>");
    expect(
      result.notices.some((n) => n.includes("CODE_SCANNER_PI_GATE_ROUTE")),
    ).toBe(true);
    expect(
      result.notices.some((n) => n.includes("without a pinned revision")),
    ).toBe(true);
  });
});

describe("resolvePiGateDefault — probe and pin check", () => {
  it("enables a pinned implicit address when the served run matches", async () => {
    const { calls, probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        envUrl: GATE_URL,
        resolved: PINNED_GATE,
        file: { piGate: { url: GATE_URL, ...PIN } },
        probe,
      }),
    );
    expect(result.piGate).toEqual(PINNED_GATE);
    expect(result.status).toEqual({
      enabled: true,
      reason: "enabled",
      model: "kev-latest",
      threshold: 0.2,
      revision: PIN.modelRevision,
    });
    expect(result.notices).toEqual([]);
    expect(calls).toEqual([GATE_URL]);
  });

  it("is off when the served run does not match the pin", async () => {
    const { probe } = probeRecording(up("other/repo@other-rev"));
    const result = await resolvePiGateDefault(
      baseInput({
        envUrl: GATE_URL,
        resolved: PINNED_GATE,
        file: { piGate: { url: GATE_URL, ...PIN } },
        probe,
      }),
    );
    expect(result.piGate).toBeUndefined();
    expect(result.status.reason).toBe("pin-mismatch");
    expect(result.notices[0]).toContain("pin");
  });

  it("is off when the model is absent from the served list", async () => {
    const { probe } = probeRecording({
      status: "up",
      models: [{ name: "other-model", run: "a@b" }],
    });
    const result = await resolvePiGateDefault(
      baseInput({
        envUrl: GATE_URL,
        resolved: PINNED_GATE,
        file: { piGate: { url: GATE_URL, ...PIN } },
        probe,
      }),
    );
    expect(result.status.reason).toBe("pin-mismatch");
  });

  it("fails open with one notice when the service does not answer", async () => {
    const { probe } = probeRecording({ status: "down" });
    const result = await resolvePiGateDefault(
      baseInput({
        flags: { piGateUrl: GATE_URL },
        resolved: gate(),
        probe,
      }),
    );
    expect(result.piGate).toBeUndefined();
    expect(result.status.reason).toBe("probe-failed");
    expect(result.notices).toHaveLength(1);
    expect(result.notices[0]).toContain("did not answer");
    expect(result.notices[0]).toContain(GATE_URL);
  });

  it("lets the flag beat a config opt-out (explicit address still wins)", async () => {
    const { probe } = probeRecording(up());
    const result = await resolvePiGateDefault(
      baseInput({
        flags: { piGateUrl: GATE_URL },
        file: { piGate: false },
        resolved: gate(),
        probe,
      }),
    );
    expect(result.status.enabled).toBe(true);
  });

  it("rejects an address outside the loopback/https boundary", async () => {
    for (const resolved of [
      gate({ url: "http://gate.example:8009" }),
      gate({ url: "not a url" }),
      // Userinfo/query/fragment must never reach the stored request.
      gate({ url: "http://user:secret@127.0.0.1:8009" }),
      gate({ url: "http://127.0.0.1:8009/v1?token=T" }),
      gate({ url: "https://gate.example/v1#secret" }),
    ]) {
      const { calls, probe } = probeRecording(up());
      const result = await resolvePiGateDefault(
        baseInput({
          flags: { piGateUrl: resolved.url },
          resolved,
          probe,
        }),
      );
      expect(result.status.reason).toBe("invalid-url");
      expect(result.notices).toHaveLength(1);
      expect(calls).toEqual([]);
    }
  });
});
