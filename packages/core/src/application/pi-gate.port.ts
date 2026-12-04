// Classifier-gate port (spec pi-classifier-gate): the cheap decision
// model in front of the Pi stream. The application declares the port;
// @codescan/detectors implements it over the System One HTTP contract
// and apps/cli builds it from the resolved configuration.

import { sha256Hex } from "../domain/sha256.js";
import type { PiGateConfig } from "./scan-types.js";

/** Token accounting of one live gate call — feeds `piGateUsage`,
 * never `usage.piTokens` (spec pi-classifier-gate). */
export interface PiGateCallUsage {
  readonly input: number;
  readonly output: number;
}

/** One classifier verdict for one file: a probability in 0..1, or a
 * typed failure. A failure is never a clean verdict — the selection
 * sends the file to Pi (fail-open). */
export type PiGateOutcome =
  | {
      readonly status: "scored";
      readonly score: number;
      /** Present only when the service reported token usage. */
      readonly usage?: PiGateCallUsage;
    }
  | { readonly status: "error"; readonly code: string };

export interface PiGateInput {
  /** Repo-relative path — for diagnostics only; never sent to the service. */
  readonly path: string;
  /** Decoded file text (the same bytes the detectors would see). */
  readonly text: string;
  readonly signal: AbortSignal | undefined;
}

/** The gate's own limits: calls run in their own lane, never wider than
 * the configured concurrency, and each call is bounded by a deadline. */
export interface PiGate {
  /** Identity of the gate contract and its question set — part of the
   * resume fingerprint (spec pi-classifier-gate: identity). */
  readonly version: string;
  readonly concurrency: number;
  readonly timeoutMs: number;
  /** Never throws: a transport failure comes back as
   * {@link PiGateOutcome} `error`. */
  classify(input: PiGateInput): Promise<PiGateOutcome>;
}

/** Gate-decision cache (spec pi-classifier-gate): a score per content
 * hash under the gate's full identity. Only scored verdicts are stored —
 * a failure is transient, never a verdict worth replaying. The store is
 * a separate namespace from the findings cache: the two never share a
 * key space or an envelope. */
export interface PiGateDecisionStore {
  /** The cached score, or undefined on a miss (absent, broken or
   * foreign envelope all read as misses). */
  get(key: string): number | undefined;
  set(key: string, score: number): void;
  flush(): Promise<void>;
}

/** No-op decision store — substituted under `--reveal`/`--no-cache` and
 * whenever no store was wired, so the decision path cannot be
 * mis-configured into touching the findings cache. */
export const createNullPiGateDecisionStore = (): PiGateDecisionStore => ({
  get: () => undefined,
  set: () => undefined,
  flush: () => Promise.resolve(),
});

/** Decision key: `<sha256>|pi-gate|<gate identity>` digested to the
 * store's 64-hex key space. The identity covers every fingerprinted
 * gate field — endpoint, model, threshold, the adapter's contract and
 * question set, timeout and the deployment pin — so a gate change can
 * never replay a verdict made by another gate (spec pi-classifier-gate:
 * identity). */
export const piGateDecisionKey = (
  sha256: string,
  gate: PiGateConfig,
  adapterVersion: string,
): string =>
  sha256Hex(
    JSON.stringify([
      sha256,
      "pi-gate",
      adapterVersion,
      gate.threshold,
      gate.url ?? null,
      gate.model ?? null,
      gate.timeoutMs ?? null,
      gate.modelRevision ?? null,
      gate.routeFingerprint ?? null,
    ]),
  );
