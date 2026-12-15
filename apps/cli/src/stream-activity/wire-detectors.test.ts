import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorInput, OssTool } from "@codescan/core";
import * as detectorExports from "@codescan/detectors";
import { describe, expect, it, vi } from "vitest";

import { TEST_PI_PROVIDER } from "../pi/provider.fixture.js";
import type { ResolvedInput } from "../scan-command/scan-input.js";
import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import * as detectorWiring from "./wire-detectors.js";
import { buildDetectors, detectorInput as detectorInputOf } from "./wire-detectors.js";

const detectorsMock = vi.hoisted(() => ({
  createPiDetector: vi.fn(),
  createOssDetector: vi.fn(),
  createAgwDetector: vi.fn(),
}));

vi.mock("@codescan/detectors", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@codescan/detectors")>();
  detectorsMock.createPiDetector.mockImplementation(mod.createPiDetector);
  detectorsMock.createOssDetector.mockImplementation(mod.createOssDetector);
  detectorsMock.createAgwDetector.mockImplementation(mod.createAgwDetector);
  return {
    ...mod,
    createPiDetector: detectorsMock.createPiDetector,
    createOssDetector: detectorsMock.createOssDetector,
    createAgwDetector: detectorsMock.createAgwDetector,
  };
});

const detectorInput = (ossTools?: readonly OssTool[]) => ({
  streams: ["oss"],
  customSpecs: [],
  internalDomains: [],
  roster: [],
  repoRoot: "/repo",
  configDir: "/cfg",
  trackedPaths: new Set<string>(),
  maxFileBytes: 1024,
  ossWorkers: 0,
  fioTaskTimeoutMs: undefined,
  piProvider: TEST_PI_PROVIDER,
  ...(ossTools === undefined ? {} : { ossTools }),
  env: {},
});

describe("deferred judge wiring", () => {
  it("does not expose an invocation helper through CLI detector wiring", () => {
    expect("applyJudge" in detectorWiring).toBe(false);
  });

  it("does not expose the Jev adapter through the detector package", () => {
    expect("createJevJudge" in detectorExports).toBe(false);
  });

  it("does not expose the Jev endpoint through the detector package", () => {
    expect("JEV_ENDPOINT" in detectorExports).toBe(false);
  });

  it("does not expose the Jev API-key name through the detector package", () => {
    expect("JEV_API_KEY_ENV" in detectorExports).toBe(false);
  });
});

describe("buildDetectors", () => {
  it("builds an OSS detector with only the selected FIO tool", async () => {
    const built = buildDetectors(detectorInput(["fio"]));

    expect(built.detectors[0]?.id).toBe("oss");
    expect(built.detectors[0]?.version).toBe("oss@0.5.1");
    await built.close();
  });

  it("passes the resolved max file size to the OSS detector", async () => {
    const built = buildDetectors(detectorInput(["fio"]));

    expect(detectorsMock.createOssDetector).toHaveBeenCalledWith(
      expect.objectContaining({ maxFileBytes: 1024 }),
    );
    await built.close();
  });

  it("keeps both OSS tools enabled when the selection is omitted", async () => {
    const built = buildDetectors(detectorInput());

    expect(built.detectors[0]?.id).toBe("oss");
    expect(built.detectors[0]?.version).toMatch(/^oss@0\.5\.1\+gl:/);
    await built.close();
  });

  it("refuses the removed laya stream", () => {
    expect(() => buildDetectors({ ...detectorInput(), streams: ["laya"] })).toThrow(/laya/);
  });

  it("refuses the pi stream without provider settings, naming no default", () => {
    const { piProvider, ...withoutProvider } = detectorInput();
    expect(piProvider).toBeDefined();
    expect(() => buildDetectors({ ...withoutProvider, streams: ["pi"] })).toThrow(/"pi" section/);
  });

  splitStep0011();
});

describe("custom command wiring", () => {
  it("runs the command child in the config dir, not the repo root or launch dir", async () => {
    const repoRoot = realpathSync(mkdtempSync(join(tmpdir(), "wire-repo-")));
    const configDir = realpathSync(mkdtempSync(join(tmpdir(), "wire-cfg-")));
    try {
      const built = buildDetectors({
        ...detectorInput(),
        streams: ["mytool"],
        repoRoot,
        configDir,
        customSpecs: [
          {
            id: "mytool",
            kind: "command",
            command: process.execPath,
            args: [
              "-e",
              `require("node:fs").writeFileSync(${JSON.stringify(join(configDir, "cwd.txt"))}, process.cwd())`,
            ],
          },
        ],
        env: { PATH: process.env.PATH ?? "" },
      });
      await splitStep0002(built, configDir, repoRoot);
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});

describe("buildDetectors close", () => {
  it("runs every closer even when an earlier one rejects", async () => {
    const closed = createMutableArray<string>();
    detectorsMock.createOssDetector.mockReturnValueOnce({
      id: "oss",
      version: "oss@test",
      scan: vi.fn(),
      close: () => {
        closed.push("oss");
        return Promise.reject(new Error("pool stuck"));
      },
    });
    detectorsMock.createAgwDetector.mockReturnValueOnce({
      id: "agw",
      version: "agw@test",
      scan: vi.fn(),
      close: () => {
        closed.push("agw");
        return Promise.resolve();
      },
    });

    const built = buildDetectors({
      ...detectorInput(["fio"]),
      streams: ["oss", "agw"],
    });

    // The failing cleanup must not keep the remaining closers (the OSS
    // worker pool above all) from running, and it still surfaces.
    await expect(built.close()).rejects.toThrow("pool stuck");
    expect(closed).toEqual(["oss", "agw"]);
  });
});

const caseConst0004: (piBatch: boolean) => ResolvedInput = (piBatch: boolean): ResolvedInput => ({
  config: {
    streams: ["pi"],
    maxFileBytes: 1024,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: true,
    cacheDir: ".cache",
    reveal: false,
    noFail: false,
    allowCheckErrors: false,
    failOnSkip: false,
    piBatch,
    customDetectors: [],
  },
  customSpecs: [],
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: [],
  roster: [],
  inputNotices: [],
});

function caseStep0005(resolved: (piBatch: boolean) => ResolvedInput): void {
  expect(
    detectorInputOf(resolved(true), { streams: ["pi"], trackedPaths: new Set(), env: {} }).piBatch,
  ).toBe(true);
  expect(
    detectorInputOf(resolved(false), { streams: ["pi"], trackedPaths: new Set(), env: {} }).piBatch,
  ).toBe(false);
}

async function splitStep0001(on: detectorWiring.BuiltDetectors): Promise<void> {
  expect(on.detectors[0]?.batching).toBeDefined();
  expect(on.detectors[0]?.piReviewProvenance?.detectorVersion).toMatch(/\+batch$/);
  await on.close();
  const off = buildDetectors({ ...detectorInput(), streams: ["pi"] });
  expect(off.detectors[0]?.batching).toBeUndefined();
  expect(off.detectors[0]?.version).not.toMatch(/\+batch/);
  await off.close();
  const optedOut = buildDetectors({
    ...detectorInput(),
    streams: ["pi"],
    piBatch: false,
  });
  expect(optedOut.detectors[0]?.batching).toBeUndefined();
  expect(optedOut.detectors[0]?.version).not.toMatch(/\+batch/);
  expect(optedOut.detectors[0]?.piReviewProvenance?.detectorVersion).not.toMatch(/\+batch/);
  await optedOut.close();
}

async function splitStep0002(
  built: detectorWiring.BuiltDetectors,
  configDir: string,
  repoRoot: string,
): Promise<void> {
  const [detector] = built.detectors;
  await detector?.scan({
    item: { path: "a.ts", text: "x\n" },
    signal: new AbortController().signal,
  } as DetectorInput);
  expect(configDir).not.toBe(repoRoot);
  expect(configDir).not.toBe(process.cwd());
  expect(readFileSync(join(configDir, "cwd.txt"), "utf8")).toBe(configDir);
  await built.close();
}

async function splitStep0003(): Promise<void> {
  const pins = { modelRevision: "rev-pinned", routeFingerprint: "r-9" };
  const route = async (piBatch: boolean) => {
    const built = buildDetectors({
      ...detectorInput(),
      streams: ["pi"],
      piPins: pins,
      piBatch,
    });
    const value = built.detectors[0]?.piReviewProvenance?.routeFingerprint;
    await built.close();
    return value;
  };
  expect(await route(true)).not.toBe(await route(false));
  expect(await route(true)).toBe(await route(true));
}

async function splitStep0004(): Promise<void> {
  const built = buildDetectors({
    ...detectorInput(),
    streams: ["pi"],
    piPins: {
      modelRevision: "rev-pinned",
      routeFingerprint: "gateway:route-9",
    },
  });
  expect(built.detectors[0]?.id).toBe("pi");
  const provenance = built.detectors[0]?.piReviewProvenance;
  expect(provenance?.modelRevision).toBe("rev-pinned");
  expect(provenance?.routeFingerprint).toMatch(/^gateway:route-9\+skill\.[0-9a-f]{12}$/);
  await built.close();
}

async function splitStep0005(): Promise<void> {
  const built = buildDetectors({
    ...detectorInput(),
    streams: ["pi"],
    piProvider: {
      providerId: "gateway",
      apiKeyEnv: "LLM_API_KEY",
      modelId: "model-a",
    },
  });
  expect(built.detectors[0]?.version).toBe("pi@0.9.0:model-a");
  await built.close();
}

function splitStep0006(): void {
  it("derives the batch version from the shared suffix constant", () => {
    // One constant for both packages: the detector builds its version
    // with it, the CLI's resume/stream-retry fingerprints read it back.
    expect(detectorExports.piDetectorVersion("m", true)).toBe(
      `pi@0.9.0:m${detectorExports.PI_BATCH_VERSION_SUFFIX}`,
    );
    expect(detectorExports.piDetectorVersion("m", true)).toMatch(/\+batch$/);
  });
  it("forwards the resolved piBatch toggle to detector wiring unconditionally", () => {
    const resolved = caseConst0004;
    caseStep0005(resolved);
  });
}

function splitStep0007(): void {
  it("wires pi batching only when the resolved config enables it", async () => {
    const on = buildDetectors({
      ...detectorInput(),
      streams: ["pi"],
      piBatch: true,
      piBatchMaxFiles: 3,
      piBatchMaxInputTokens: 4000,
    });
    expect(on.detectors[0]?.version).toMatch(/\+batch$/);
    await splitStep0001(on);
  });
  splitStep0006();
}

function splitStep0008(): void {
  it("keeps unknown provenance when no pi pins are configured", async () => {
    const built = buildDetectors({ ...detectorInput(), streams: ["pi"] });

    expect(built.detectors[0]?.piReviewProvenance).toMatchObject({
      modelRevision: "unknown",
      routeFingerprint: "unknown",
    });
    await built.close();
  });
  splitStep0007();
}

function splitStep0009(): void {
  it("passes the configured internal domains to the pi detector", async () => {
    const built = buildDetectors({
      ...detectorInput(),
      streams: ["pi"],
      internalDomains: ["corp.example"],
    });
    expect(detectorsMock.createPiDetector).toHaveBeenCalledWith(
      expect.objectContaining({ internalDomains: ["corp.example"] }),
    );
    await built.close();
  });
  splitStep0008();
}

function splitStep0010(): void {
  it("binds the pinned route to the skills the run reads", async () => {
    await splitStep0003();
  });
  it("passes the configured pi thinking level to the detector", async () => {
    const built = buildDetectors({
      ...detectorInput(),
      streams: ["pi"],
      piThinking: "off",
    });
    expect(detectorsMock.createPiDetector).toHaveBeenCalledWith(
      expect.objectContaining({ thinking: "off" }),
    );
    await built.close();
  });
  splitStep0009();
}

function splitStep0011(): void {
  it("takes provider and model of the pi provenance from the configuration", async () => {
    const built = buildDetectors({ ...detectorInput(), streams: ["pi"] });
    const provenance = built.detectors[0]?.piReviewProvenance;
    expect(provenance?.providerId).toBe("test-provider");
    expect(provenance?.modelId).toBe("test/model-1");
    expect(built.detectors[0]?.version).toContain("test/model-1");
    await built.close();
  });
  it("keeps the detector version of the former hard-coded model", async () => {
    await splitStep0005();
  });
  it("carries operator pi pins into the detector provenance", async () => {
    await splitStep0004();
  });
  splitStep0010();
}
