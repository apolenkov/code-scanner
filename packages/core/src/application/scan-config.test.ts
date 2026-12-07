import { describe, expect, it } from "vitest";

import { OSS_TOOLS } from "../domain/finding-kind.js";
import type { CustomDetectorSpec, ScanFileConfig } from "./scan-config.js";
import {
  INTERNAL_DOMAIN_SEED,
  resolveScanConfig,
  SCAN_DEFAULTS,
  unknownStreamNames,
} from "./scan-config.js";
import { streamConfigHash } from "./stream-config-hash.js";

const customSpec: CustomDetectorSpec = {
  id: "extcheck",
  kind: "http",
  endpoint: "https://extcheck.example/check",
  headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
  kindMap: { PERSON: "person-name", "*": "agw-entity" },
};

describe("SCAN_DEFAULTS", () => {
  it("enables only the local oss stream by default (external streams are opt-in)", () => {
    expect(SCAN_DEFAULTS.streams).toEqual(["oss"]);
  });

  it("ships the spec defaults: 1 MiB cap, agw 8, pi 8", () => {
    expect(SCAN_DEFAULTS.maxFileBytes).toBe(1024 * 1024);
    expect(SCAN_DEFAULTS.concurrency.agw).toBe(8);
    expect(SCAN_DEFAULTS.concurrency.pi).toBe(8);
  });

  it("carries the built-in internal-domain seed from the cli-contract spec", () => {
    expect(INTERNAL_DOMAIN_SEED).toEqual([
      "northwind.example",
      "contoso.example",
      "fabrikam.example",
    ]);
  });
});

describe("resolveScanConfig precedence (CLI flag > config file > default)", () => {
  it("falls back to built-in defaults when nothing is set", () => {
    const resolved = resolveScanConfig({}, undefined);
    expect(resolved.streams).toEqual(["oss"]);
    expect(resolved.maxFileBytes).toBe(1024 * 1024);
    expect(resolved.concurrency).toEqual(SCAN_DEFAULTS.concurrency);
    expect(resolved.cacheEnabled).toBe(true);
    expect(resolved.reveal).toBe(false);
    expect(resolved.noFail).toBe(false);
    expect(resolved.customDetectors).toEqual([]);
  });

  it("applies the config file value when no CLI flag overrides it", () => {
    const file: ScanFileConfig = { concurrency: { pi: 2 } };
    const resolved = resolveScanConfig({}, file);
    expect(resolved.concurrency.pi).toBe(2);
    // Untouched knobs keep their defaults.
    expect(resolved.concurrency.agw).toBe(8);
  });

  it("lets a specific CLI flag beat the config file", () => {
    const file: ScanFileConfig = { concurrency: { pi: 2 } };
    const resolved = resolveScanConfig({ piConcurrency: 6 }, file);
    expect(resolved.concurrency.pi).toBe(6);
  });

  it("treats --concurrency as a rescaled default: file pins still win", () => {
    const file: ScanFileConfig = { concurrency: { pi: 2 } };
    const resolved = resolveScanConfig({ concurrency: 16 }, file);
    expect(resolved.concurrency.pi).toBe(2);
    expect(resolved.concurrency.agw).toBe(16);
    expect(resolved.concurrency.oss).toBe(16);
    expect(resolved.concurrency.files).toBe(16);
  });

  it("lets a specific CLI flag beat the global --concurrency scale", () => {
    const resolved = resolveScanConfig(
      { concurrency: 16, piConcurrency: 3 },
      undefined,
    );
    expect(resolved.concurrency.pi).toBe(3);
    expect(resolved.concurrency.agw).toBe(16);
  });

  it("resolves streams CLI > file > default", () => {
    const file: ScanFileConfig = { streams: ["oss"] };
    expect(resolveScanConfig({}, file).streams).toEqual(["oss"]);
    expect(resolveScanConfig({ streams: ["agw"] }, file).streams).toEqual([
      "agw",
    ]);
  });

  it("--no-cache beats a file cache.enabled=true", () => {
    const file: ScanFileConfig = { cache: { enabled: true } };
    expect(resolveScanConfig({ noCache: true }, file).cacheEnabled).toBe(false);
    expect(resolveScanConfig({}, file).cacheEnabled).toBe(true);
    expect(
      resolveScanConfig({}, { cache: { enabled: false } }).cacheEnabled,
    ).toBe(false);
  });

  it("resolves out/domainsFile/namesFile/piMaxFiles with the same precedence", () => {
    const file: ScanFileConfig = {
      out: "from-config",
      domainsFile: "d.txt",
      namesFile: "n.txt",
      piMaxFiles: 50,
    };
    const fromFile = resolveScanConfig({}, file);
    expect(fromFile.out).toBe("from-config");
    expect(fromFile.domainsFile).toBe("d.txt");
    expect(fromFile.namesFile).toBe("n.txt");
    expect(fromFile.piMaxFiles).toBe(50);

    const flagged = resolveScanConfig({ out: "from-cli", piMaxFiles: 5 }, file);
    expect(flagged.out).toBe("from-cli");
    expect(flagged.piMaxFiles).toBe(5);
  });

  it("resolves maskEdge flag-over-file; absent stays absent", () => {
    expect(resolveScanConfig({}, undefined)).not.toHaveProperty("maskEdge");
    expect(resolveScanConfig({}, {})).not.toHaveProperty("maskEdge");
    expect(resolveScanConfig({}, { maskEdge: 1 }).maskEdge).toBe(1);
    expect(resolveScanConfig({ maskEdge: 0 }, {}).maskEdge).toBe(0);
    expect(resolveScanConfig({ maskEdge: 0 }, { maskEdge: 1 }).maskEdge).toBe(
      0,
    );
    // A flag of 2 beats a narrower file: the flag is the CLI tier.
    expect(resolveScanConfig({ maskEdge: 2 }, { maskEdge: 0 }).maskEdge).toBe(
      2,
    );
  });

  it("resolves piThinking from the file only; absent stays absent", () => {
    expect(resolveScanConfig({}, { piThinking: "off" }).piThinking).toBe("off");
    expect(resolveScanConfig({}, {}).piThinking).toBeUndefined();
  });

  it("resolves piBatch flag-over-file; the bounds are file-only", () => {
    const file: ScanFileConfig = {
      piBatch: true,
      piBatchMaxFiles: 8,
      piBatchMaxInputTokens: 4000,
    };
    const fromFile = resolveScanConfig({}, file);
    expect(fromFile.piBatch).toBe(true);
    expect(fromFile.piBatchMaxFiles).toBe(8);
    expect(fromFile.piBatchMaxInputTokens).toBe(4000);
    // Default on: neither tier sets anything → batch mode.
    expect(resolveScanConfig({}, {}).piBatch).toBe(true);
    // Explicit opt-out beats every other tier; explicit opt-in beats a
    // file-set opt-out.
    expect(
      resolveScanConfig({ piBatch: false }, { piBatch: true }).piBatch,
    ).toBe(false);
    expect(resolveScanConfig({}, { piBatch: false }).piBatch).toBe(false);
    expect(
      resolveScanConfig({ piBatch: true }, { piBatch: false }).piBatch,
    ).toBe(true);
  });

  it("carries fioTaskTimeoutMs from the config file (no CLI flag)", () => {
    const resolved = resolveScanConfig({}, { fioTaskTimeoutMs: 15_000 });
    expect(resolved.fioTaskTimeoutMs).toBe(15_000);
    expect(resolveScanConfig({}, {}).fioTaskTimeoutMs).toBeUndefined();
  });

  it("keeps reveal/noFail flag-only (never settable from a shared config file)", () => {
    const file: ScanFileConfig = { out: "x" };
    const resolved = resolveScanConfig({ reveal: true, noFail: true }, file);
    expect(resolved.reveal).toBe(true);
    expect(resolved.noFail).toBe(true);
  });

  it("carries customDetectors from the config file", () => {
    const resolved = resolveScanConfig({}, { customDetectors: [customSpec] });
    expect(resolved.customDetectors).toEqual([customSpec]);
  });

  it("resolves no gate when the run opts out", () => {
    const file: ScanFileConfig = {
      piGate: { url: "http://127.0.0.1:8009" },
    };
    // The flag is unconditional.
    expect(resolveScanConfig({ noPiGate: true }, file).piGate).toBeUndefined();
    // A trusted piGate:false drops the file address...
    expect(resolveScanConfig({}, { piGate: false }).piGate).toBeUndefined();
    // ...but an explicit --pi-gate-url still wins (flag > file).
    expect(
      resolveScanConfig(
        { piGateUrl: "http://127.0.0.1:8009" },
        { piGate: false },
      ).piGate,
    ).toMatchObject({ url: "http://127.0.0.1:8009" });
  });

  it("carries the gate deployment pin through resolution", () => {
    const resolved = resolveScanConfig(
      {},
      {
        piGate: {
          url: "http://127.0.0.1:8009",
          modelRevision: "rev-1",
          routeFingerprint: "route-1",
        },
      },
    );
    expect(resolved.piGate).toMatchObject({
      url: "http://127.0.0.1:8009",
      modelRevision: "rev-1",
      routeFingerprint: "route-1",
    });
  });

  it("honours injected machine defaults (oss workers follow the host)", () => {
    const resolved = resolveScanConfig({}, undefined, {
      ...SCAN_DEFAULTS,
      concurrency: { ...SCAN_DEFAULTS.concurrency, oss: 2 },
    });
    expect(resolved.concurrency.oss).toBe(2);
  });
});

describe("unknownStreamNames", () => {
  it("accepts built-in ids and ids declared in customDetectors", () => {
    expect(unknownStreamNames(["agw", "extcheck"], [customSpec])).toEqual([]);
  });

  it("names unknown stream values", () => {
    expect(unknownStreamNames(["agw", "bogus"], [])).toEqual(["bogus"]);
  });
});

describe("streamConfigHash", () => {
  const base = {
    streams: ["agw", "oss"],
    internalDomains: ["northwind.example"],
    roster: ["Иванов Иван Иванович"],
    maxFileBytes: 1024,
  };

  it("is deterministic and order-insensitive for streams/domains/roster", () => {
    const a = streamConfigHash(base);
    const b = streamConfigHash({
      ...base,
      streams: ["oss", "agw"],
      internalDomains: ["northwind.example"],
    });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when a stream-affecting knob changes", () => {
    const a = streamConfigHash(base);
    expect(
      streamConfigHash({
        ...base,
        internalDomains: ["northwind.example", "contoso.example"],
      }),
    ).not.toBe(a);
    expect(streamConfigHash({ ...base, piMaxFiles: 10 })).not.toBe(a);
  });

  it("covers the oss tool subset — canonicalized, absent means full", () => {
    const a = streamConfigHash(base);
    // Absent and the explicit full set (any order/duplicates) are the
    // same effective input → same fingerprint.
    expect(streamConfigHash({ ...base, ossTools: OSS_TOOLS })).toBe(a);
    expect(streamConfigHash({ ...base, ossTools: ["fio", "gitleaks"] })).toBe(
      a,
    );
    expect(
      streamConfigHash({ ...base, ossTools: ["gitleaks", "fio", "fio"] }),
    ).toBe(a);
    // A subset or an empty selection is a different input.
    expect(streamConfigHash({ ...base, ossTools: ["fio"] })).not.toBe(a);
    expect(streamConfigHash({ ...base, ossTools: ["gitleaks"] })).not.toBe(a);
    expect(streamConfigHash({ ...base, ossTools: [] })).not.toBe(a);
  });

  it("fingerprints Pi provider, model, revision and route separately", () => {
    const provenance = {
      providerId: "gateway",
      modelId: "model-a",
      modelRevision: "unknown",
      routeFingerprint: "backend-fingerprint-a",
      detectorVersion: "pi@0.5.0:model-a",
      contractVersion: "pi-review-v1",
    } as const;
    const a = streamConfigHash({ ...base, piReviewProvenance: provenance });
    expect(
      streamConfigHash({
        ...base,
        piReviewProvenance: {
          ...provenance,
          routeFingerprint: "backend-fingerprint-b",
        },
      }),
    ).not.toBe(a);
    expect(
      streamConfigHash({
        ...base,
        piReviewProvenance: { ...provenance, modelRevision: "release-42" },
      }),
    ).not.toBe(a);
  });

  it("covers customSpecs — canonical field order, spec order insensitive", () => {
    const a = streamConfigHash(base);
    const withSpec = streamConfigHash({ ...base, customSpecs: [customSpec] });
    expect(withSpec).not.toBe(a);
    // An endpoint/command drift changes the fingerprint.
    expect(
      streamConfigHash({
        ...base,
        customSpecs: [
          { ...customSpec, endpoint: "https://extcheck.example/v2" },
        ],
      }),
    ).not.toBe(withSpec);
    // Spec order and record key order canonicalize away.
    const commandSpec: CustomDetectorSpec = {
      id: "aaa-cmd",
      kind: "command",
      command: "x-detect",
      args: ["--json"],
      timeoutMs: 5000,
    };
    expect(
      streamConfigHash({ ...base, customSpecs: [commandSpec, customSpec] }),
    ).toBe(
      streamConfigHash({ ...base, customSpecs: [customSpec, commandSpec] }),
    );
    const reordered: CustomDetectorSpec = {
      ...customSpec,
      headersEnv: { "Z-Last": "Z_LAST", "A-First": "A_FIRST" },
    };
    const samePairs: CustomDetectorSpec = {
      ...customSpec,
      headersEnv: { "A-First": "A_FIRST", "Z-Last": "Z_LAST" },
    };
    expect(streamConfigHash({ ...base, customSpecs: [reordered] })).toBe(
      streamConfigHash({ ...base, customSpecs: [samePairs] }),
    );
  });

  it("covers fioTaskTimeoutMs — a per-file deadline changes stream output", () => {
    const a = streamConfigHash(base);
    expect(streamConfigHash({ ...base, fioTaskTimeoutMs: 30_000 })).not.toBe(a);
    expect(streamConfigHash({ ...base, fioTaskTimeoutMs: 15_000 })).not.toBe(
      streamConfigHash({ ...base, fioTaskTimeoutMs: 30_000 }),
    );
  });
});
