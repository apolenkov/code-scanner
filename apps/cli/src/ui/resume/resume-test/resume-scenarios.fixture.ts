import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ScanRecord } from "@codescan/history";

import type { Io } from "../../../exit-code/io.js";
import type { RequestFingerprint } from "../../../preflight/request-fingerprint.js";
import { buildRequestFingerprint } from "../../../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../../../scan-command/scan-input.js";
import { resolveInput } from "../../../scan-command/scan-input.js";
import type { BuiltDetectors } from "../../../stream-activity/wire-detectors.js";
import { buildDetectors, detectorInput } from "../../../stream-activity/wire-detectors.js";
import { assertResumeFingerprint, type CoveredByScanInput } from "../resume.js";
import type { CoverageCase } from "./resume-records.fixture.js";
import {
  ioOf,
  request,
  scan,
  streamRun,
  subsetToolsOf,
  withProvider,
} from "./resume-records.fixture.js";

const FIRST_RUN_ID = 4;

export const coverageInput = (testCase: CoverageCase): CoveredByScanInput => {
  const stored = scan({
    request: {
      ...request,
      streams: testCase.baseline.map((key) => (key.startsWith("oss") ? "oss" : key)),
      ...(testCase.baseline.includes("oss") ? {} : { ossTools: ["fio"] as const }),
    },
  });
  const runs = testCase.completed.map((streamKey, index) =>
    streamRun({
      id: index + FIRST_RUN_ID,
      streamKey,
      status: "completed",
      finishedAt: 5000,
    }),
  );
  const detectorId = testCase.requested.startsWith("oss") ? "oss" : testCase.requested;
  return {
    scan: stored,
    runs,
    detectorId,
    ossTools: subsetToolsOf(testCase.requested),
  };
};

export const resumeRefusalMessage = (existing: ScanRecord, current: RequestFingerprint): string => {
  try {
    assertResumeFingerprint(existing, current);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the +batch refusal");
};

const resolvePiInput = async (
  root: string,
  io: Io,
  flags: Readonly<Record<string, boolean>>,
): Promise<ResolvedInput> => {
  const input = await resolveInput({ command: "scan", target: root, flags }, io);
  if (typeof input === "number") {
    throw new TypeError("expected a resolved input");
  }
  return input;
};

const buildPiDetectors = (input: ResolvedInput, io: Io): BuiltDetectors =>
  buildDetectors(
    detectorInput(withProvider(input), {
      streams: ["pi"],
      trackedPaths: new Set(["a.ts"]),
      env: io.env,
    }),
  );

const closePiBatchChain = async (
  root: string,
  builtLegacy: BuiltDetectors,
  builtDefault: BuiltDetectors,
): Promise<void> => {
  try {
    await builtLegacy.close();
    await builtDefault.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

export interface PiBatchChain {
  readonly builtLegacy: BuiltDetectors;
  readonly builtDefault: BuiltDetectors;
  readonly legacyFp: RequestFingerprint;
  readonly defaultFp: RequestFingerprint;
  readonly close: () => Promise<void>;
}

export const buildPiBatchChain = async (): Promise<PiBatchChain> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-pibatch-"));
  const io = ioOf();
  try {
    const legacy = await resolvePiInput(root, io, { piBatch: false });
    const current = await resolvePiInput(root, io, {});
    const builtLegacy = buildPiDetectors(legacy, io);
    const builtDefault = buildPiDetectors(current, io);
    return {
      builtLegacy,
      builtDefault,
      legacyFp: buildRequestFingerprint(legacy, builtLegacy, { env: io.env }),
      defaultFp: buildRequestFingerprint(current, builtDefault, { env: io.env }),
      close: () => closePiBatchChain(root, builtLegacy, builtDefault),
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
};
