import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";
import { warnUiEgress } from "./run-report.js";
import type { ResolvedInput } from "./scan-input.js";
import { defaultStreamOptions } from "./ui-dto.js";
import { resolveUiInput } from "./ui-streams.js";
import { buildDetectors, detectorInput } from "./wire-detectors.js";

describe("defaultStreamOptions", () => {
  it("returns the static catalog", () => {
    const options = defaultStreamOptions();

    expect(options.every((option) => option.preflight === undefined)).toBe(
      true,
    );
  });
});

// Supply the synthetic provider for tests of env-only gate resolution.
const withProvider = (input: ResolvedInput): ResolvedInput => ({
  ...input,
  config: { ...input.config, piProvider: TEST_PI_PROVIDER },
});

describe("warnUiEgress", () => {
  const configOf = (reveal: boolean) => ({
    streams: ["pi"],
    maxFileBytes: 1024,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: false,
    cacheDir: ".cache",
    reveal,
    noFail: false,
    piBatch: false,
    customDetectors: [],
  });

  it("warns when the report reveals raw secret values", () => {
    const lines: string[] = [];
    warnUiEgress(configOf(true), (line) => lines.push(line));
    expect(lines.some((line) => line.includes("--reveal"))).toBe(true);
  });

  it("stays silent for a masked report", () => {
    const lines: string[] = [];
    warnUiEgress(configOf(false), (line) => lines.push(line));
    expect(lines).toEqual([]);
  });
});

// Dashboard requests carry no mode or config path in StartScanRequest, so a
// dashboard scan always resolves the default-on `pi@…+batch` identity (ADR
// 0011; spec dashboard-history "Дашборд всегда строит пакетную идентичность
// Pi").
describe("resolveUiInput", () => {
  it("builds the +batch pi identity even with piBatch false in the operator file", async () => {
    const target = await mkdtemp(join(tmpdir(), "codescan-ui-input-"));
    const env = {
      TEST_PI_API_KEY: "sentinel-key",
      PATH: "/bin",
      HOME: "/home/x",
    };
    try {
      const configPath = join(target, "operator.json");
      await writeFile(
        configPath,
        JSON.stringify({ pi: TEST_PI_PROVIDER, piBatch: false }),
      );
      const input = await resolveUiInput(
        target,
        ["pi"],
        { targetDir: target, streams: ["pi"] },
        env,
        undefined,
        { configPath },
      );
      expect(input.config.piBatch).toBe(true);

      const built = buildDetectors(
        detectorInput(input, ["pi"], new Set(["a.ts"]), env),
      );
      try {
        expect(built.detectors).toHaveLength(1);
        expect(built.detectors[0]?.version).toMatch(/\+batch$/);
        expect(built.detectors[0]?.batching).toBeDefined();
      } finally {
        await built.close();
      }
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });

  // Without --config, the environment can attest the gate deployment.
  it("enables the dashboard gate via the env pin pair", async () => {
    const target = await mkdtemp(join(tmpdir(), "codescan-ui-input-"));
    const env = {
      TEST_PI_API_KEY: "sentinel-key",
      PATH: "/bin",
      HOME: "/home/x",
      CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8009",
      CODE_SCANNER_PI_GATE_REVISION: "rev-1234",
      CODE_SCANNER_PI_GATE_ROUTE: "route-1234",
    };
    try {
      const input = await resolveUiInput(
        target,
        ["pi"],
        { targetDir: target, streams: ["pi"] },
        env,
        undefined,
        {
          piGateProbe: () =>
            Promise.resolve({
              status: "up" as const,
              models: [{ name: "kev-latest", run: "route-1234@rev-1234" }],
            }),
        },
      );
      expect(input.piGateStatus).toMatchObject({
        enabled: true,
        reason: "enabled",
        revision: "rev-1234",
      });
      expect(input.config.piGate).toMatchObject({
        url: "http://127.0.0.1:8009",
        modelRevision: "rev-1234",
        routeFingerprint: "route-1234",
      });

      const built = buildDetectors(
        detectorInput(withProvider(input), ["pi"], new Set(["a.ts"]), env),
      );
      try {
        expect(built.piGate).toBeDefined();
      } finally {
        await built.close();
      }
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });

  it("keeps the dashboard gate off without the env pin", async () => {
    const target = await mkdtemp(join(tmpdir(), "codescan-ui-input-"));
    const env = {
      TEST_PI_API_KEY: "sentinel-key",
      PATH: "/bin",
      HOME: "/home/x",
      CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8009",
    };
    try {
      const input = await resolveUiInput(
        target,
        ["pi"],
        { targetDir: target, streams: ["pi"] },
        env,
      );
      expect(input.piGateStatus).toMatchObject({
        enabled: false,
        reason: "unpinned",
      });
      expect(input.config.piGate).toBeUndefined();

      const built = buildDetectors(
        detectorInput(withProvider(input), ["pi"], new Set(["a.ts"]), env),
      );
      try {
        expect(built.piGate).toBeUndefined();
      } finally {
        await built.close();
      }
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });
});
