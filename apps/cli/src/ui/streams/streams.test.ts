import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ResolvedScanConfig } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import { warnUiEgress } from "../../retry-attempts/run-report.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { buildDetectors, detectorInput } from "../../stream-activity/wire-detectors.js";
import { defaultStreamOptions } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { resolveUiInput } from "./streams.js";

const panelConfig = (reveal: boolean): ResolvedScanConfig => ({
  streams: ["pi"],
  maxFileBytes: 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  cacheEnabled: false,
  cacheDir: ".cache",
  reveal,
  noFail: false,
  allowCheckErrors: false,
  failOnSkip: false,
  piBatch: false,
  customDetectors: [],
});

const warningsFor = (reveal: boolean): readonly string[] => {
  const lines = createMutableArray<string>();
  warnUiEgress(panelConfig(reveal), (line) => lines.push(line));
  return lines;
};

const expectBatchedPiDetector = async (
  input: ResolvedInput,
  env: NodeJS.ProcessEnv,
): Promise<void> => {
  expect(input.config.piBatch).toBe(true);
  const built = buildDetectors(
    detectorInput(input, { streams: ["pi"], trackedPaths: new Set(["a.ts"]), env }),
  );
  try {
    expect(built.detectors).toHaveLength(1);
    expect(built.detectors[0]?.version).toMatch(/\+batch$/);
    expect(built.detectors[0]?.batching).toBeDefined();
  } finally {
    await built.close();
  }
};

describe("defaultStreamOptions", () => {
  it("returns the static catalog", () => {
    const options = defaultStreamOptions();

    expect(options.every((option) => option.preflight === undefined)).toBe(true);
  });
});

describe("warnUiEgress", () => {
  it("warns when the report reveals raw secret values", () => {
    const lines = warningsFor(true);
    expect(lines.some((line) => line.includes("--reveal"))).toBe(true);
  });

  it("stays silent for a masked report", () => {
    expect(warningsFor(false)).toEqual([]);
  });
});

// Dashboard requests carry no mode or config path in StartScanRequest, so a
// dashboard scan always resolves the default-on `pi@…+batch` identity (ADR
// 0011; spec dashboard-history-streams "Дашборд всегда строит пакетную идентичность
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
      await writeFile(configPath, JSON.stringify({ pi: TEST_PI_PROVIDER, piBatch: false }));
      const input = await resolveUiInput({
        target,
        streams: ["pi"],
        request: { targetDir: target, streams: ["pi"] },
        env,
        deps: { configPath },
      });
      await expectBatchedPiDetector(input, env);
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });
});
