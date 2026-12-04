// Persistent Pi-gate decision cache (spec pi-classifier-gate). Scores
// live under <cacheDir>/pi-gate/ with their own envelope and schema
// epoch — the decision namespace never shares a key space or an envelope
// with findings. Trust posture is identical to the findings cache: the
// payload is untrusted input, strictly validated, and anything broken,
// foreign or rider-carrying reads as a miss. A disabled gate writes
// nothing at all — no pi-gate directory is left behind.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PiGateDecisionStore } from "../application/pi-gate.port.js";
import { isRecord } from "../domain/finding.js";
import {
  type CacheWarn,
  ensureCacheDir,
  fileFor,
  warnOnce,
  writeJsonAtomic,
} from "./cache-disk.js";
import { hasOnlyKeys } from "./cache-envelope.js";

export type { PiGateDecisionStore } from "../application/pi-gate.port.js";
export {
  createNullPiGateDecisionStore,
  piGateDecisionKey,
} from "../application/pi-gate.port.js";

const GATE_DIR_NAME = "pi-gate";
const GATE_SCHEMA_VERSION = 1;

interface GateDecisionEnvelope {
  readonly schemaVersion: number;
  readonly score: number;
}

const GATE_ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "score",
]);

const isScoreValue = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

/** Same trust posture as the findings envelope: strict key allowlist,
 * pinned schema epoch and a range-checked score — anything else reads
 * as a miss. */
const isGateDecisionEnvelope = (
  value: unknown,
): value is GateDecisionEnvelope =>
  isRecord(value) &&
  hasOnlyKeys(value, GATE_ENVELOPE_KEYS) &&
  value.schemaVersion === GATE_SCHEMA_VERSION &&
  isScoreValue(value.score);

const readDecisionDisk = (
  memory: Map<string, number | null>,
  dir: string,
  key: string,
): number | undefined => {
  const score = (() => {
    try {
      const parsed: unknown = JSON.parse(
        readFileSync(fileFor(dir, key), "utf8"),
      );
      return isGateDecisionEnvelope(parsed) ? parsed.score : undefined;
    } catch {
      return undefined;
    }
  })();
  memory.set(key, score ?? null);
  return score;
};

const writeDecisionEntry = async (
  memory: ReadonlyMap<string, number | null>,
  dir: string,
  key: string,
): Promise<void> => {
  const score = memory.get(key);
  if (score === undefined || score === null) {
    return;
  }
  const envelope: GateDecisionEnvelope = {
    schemaVersion: GATE_SCHEMA_VERSION,
    score,
  };
  await writeJsonAtomic(fileFor(dir, key), envelope);
};

/**
 * File-based PiGateDecisionStore under <cacheDir>/pi-gate/ — the gate's
 * own namespace inside the shared disk cache. An empty flush writes
 * nothing at all: a run without a gate leaves no pi-gate directory
 * behind (spec pi-classifier-gate).
 */
export const createFilePiGateDecisionStore = (
  cacheDir: string,
  warn?: CacheWarn,
): PiGateDecisionStore => {
  const notice = warnOnce(warn);
  const dir = join(cacheDir, GATE_DIR_NAME);
  const memory = new Map<string, number | null>();
  const dirty = new Set<string>();

  return {
    get: (key) => {
      const hit = memory.get(key);
      return hit === undefined
        ? readDecisionDisk(memory, dir, key)
        : (hit ?? undefined);
    },
    set: (key, score) => {
      memory.set(key, score);
      dirty.add(key);
    },
    flush: async () => {
      const batch = [...dirty];
      for (const key of batch) {
        dirty.delete(key);
      }
      if (batch.length === 0) return;
      try {
        await ensureCacheDir(dir, notice);
        await Promise.all(
          batch.map((key) => writeDecisionEntry(memory, dir, key)),
        );
      } catch (error) {
        for (const key of batch) {
          dirty.add(key);
        }
        throw error;
      }
    },
  };
};
