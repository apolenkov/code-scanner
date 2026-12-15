import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import { warnUiEgress } from "../../retry-attempts/run-report.js";
import { buildDetectors, detectorInput } from "../../stream-activity/wire-detectors.js";
import { defaultStreamOptions } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { resolveUiInput } from "./streams.js";

describe("defaultStreamOptions", () => {
  it("returns the static catalog", () => {
    const options = defaultStreamOptions();

    expect(options.every((option) => option.preflight === undefined)).toBe(true);
  });
});

describe("warnUiEgress", () => {
  const configOf = caseConst0001;
  caseStep0002(configOf);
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
      await splitStep0001(input, env);
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });
});

const caseConst0001: (reveal: boolean) => {
  streams: string[];
  maxFileBytes: number;
  concurrency: { files: number; agw: number; pi: number; oss: number };
  cacheEnabled: boolean;
  cacheDir: string;
  reveal: boolean;
  noFail: boolean;
  allowCheckErrors: boolean;
  failOnSkip: boolean;
  piBatch: boolean;
  customDetectors: never[];
} = (reveal: boolean) => ({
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

function caseStep0002(
  configOf: (reveal: boolean) => {
    streams: string[];
    maxFileBytes: number;
    concurrency: { files: number; agw: number; pi: number; oss: number };
    cacheEnabled: boolean;
    cacheDir: string;
    reveal: boolean;
    noFail: boolean;
    allowCheckErrors: boolean;
    failOnSkip: boolean;
    piBatch: boolean;
    customDetectors: never[];
  },
): void {
  it("warns when the report reveals raw secret values", () => {
    const lines = createMutableArray<string>();
    warnUiEgress(configOf(true), (line) => lines.push(line));
    expect(lines.some((line) => line.includes("--reveal"))).toBe(true);
  });
  it("stays silent for a masked report", () => {
    const lines = createMutableArray<string>();
    warnUiEgress(configOf(false), (line) => lines.push(line));
    expect(lines).toEqual([]);
  });
}

async function splitStep0001(
  input: import("../../scan-command/scan-input.js").ResolvedInput,
  env: { TEST_PI_API_KEY: string; PATH: string; HOME: string },
): Promise<void> {
  expect(input.config.piBatch).toBe(true);
  const built = buildDetectors(
    detectorInput(input, { streams: ["pi"], trackedPaths: new Set(["a.ts"]), env: env }),
  );
  try {
    expect(built.detectors).toHaveLength(1);
    expect(built.detectors[0]?.version).toMatch(/\+batch$/);
    expect(built.detectors[0]?.batching).toBeDefined();
  } finally {
    await built.close();
  }
}
