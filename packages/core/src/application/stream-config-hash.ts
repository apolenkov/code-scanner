// Stream-config fingerprint (spec scan-orchestration): the deterministic
// digest of every stream-affecting input — the configHash component of
// every cache key and the resume fingerprint (plan C4). Sensitive inputs
// (domains, roster, custom specs) are covered by the hash only — their
// plaintext never persists. Split from scan-config.ts — hashing is the
// cache/resume contract, not the merge.

import type { PiReviewProvenance } from "../domain/finding.js";
import type { OssTool } from "../domain/finding-kind.js";
import { OSS_TOOLS } from "../domain/finding-kind.js";
import { sha256Hex } from "../domain/sha256.js";
import { compareStrings } from "./compare.js";
import { DEFAULT_MASK_EDGE, type MaskEdge } from "./masking.service.js";
import { DEFAULT_PI_THINKING, type PiThinkingLevel } from "./pi-thinking.js";
import type { CustomDetectorSpec } from "./scan-config.js";

/** Inputs that change detector output — every stream-affecting knob.
 * The cache key MUST include all of them (spec scan-orchestration):
 * a partial hash silently replays stale findings. The same digest is the
 * resume fingerprint (plan C4): sensitive inputs (domains, roster,
 * custom specs) are covered by the hash only — their plaintext never
 * persists. */
export interface StreamHashInput {
  readonly streams: readonly string[];
  /** OSS tool subset of the `oss` stream — absent means the full set
   * (the same effective input, the same fingerprint). */
  readonly ossTools?: readonly OssTool[];
  readonly internalDomains: readonly string[];
  readonly roster: readonly string[];
  /** Custom-detector declarations — hashed in a canonical field order;
   * an endpoint/command/timeout drift invalidates the fingerprint. */
  readonly customSpecs?: readonly CustomDetectorSpec[];
  readonly piMaxFiles?: number;
  /** Pi batch-mode limits — change batch composition and so the output;
   * set only when the mode is on, so a disabled mode hashes as before. */
  readonly piBatchMaxFiles?: number;
  readonly piBatchMaxInputTokens?: number;
  /** Pi window target — changes how a large file is presented to the model;
   * set only when the operator overrides it, so the default hashes as before. */
  readonly piWindowTokens?: number;
  /** Pi reasoning level — a different level can change the verdicts, so it
   * enters the hash; the default level adds no key and hashes as before. */
  readonly piThinking?: PiThinkingLevel;
  /** Classifier-gate settings (spec pi-classifier-gate: identity) — the
   * endpoint, model, threshold and question version decide which groups
   * reach Pi. Absent means no gate and hashes as before; the bearer token
   * is a credential and never enters the fingerprint. */
  readonly piGate?: {
    readonly url: string;
    readonly model: string;
    readonly threshold: number;
    readonly questionsVersion: string;
    readonly timeoutMs: number;
    /** Attested deployment pin — hashed as null when unpinned. */
    readonly modelRevision?: string;
    readonly routeFingerprint?: string;
  };
  readonly piReviewProvenance?: PiReviewProvenance;
  /** Per-file FIO deadline — a limit that changes stream output. */
  readonly fioTaskTimeoutMs?: number;
  /** Excerpt mask width — the cache stores masked excerpts, so another
   * width must not replay them; the default width adds no key and hashes
   * as before. */
  readonly maskEdge?: MaskEdge;
  readonly maxFileBytes: number;
}

const sortedUnique = (values: readonly string[]): readonly string[] =>
  [...new Set(values)].sort(compareStrings);

/** A record hashes as sorted [key, value] pairs — key order in the
 * source config must not change the fingerprint. */
const sortedPairs = <V>(
  record: Readonly<Record<string, V>>,
): readonly (readonly [string, V])[] =>
  Object.entries(record).sort(([a], [b]) => compareStrings(a, b));

/** Canonical spec form: fixed key order, transport fields by kind,
 * absent optionals → null, records as sorted pairs. Only this digest
 * input is computed — a spec (endpoint, env names) never persists. */
const canonicalSpec = (spec: CustomDetectorSpec) => ({
  id: spec.id,
  kind: spec.kind,
  ...(spec.kind === "command"
    ? { command: spec.command, args: [...spec.args] }
    : { endpoint: spec.endpoint, kindMap: sortedPairs(spec.kindMap) }),
  concurrency: spec.concurrency ?? null,
  timeoutMs: spec.timeoutMs ?? null,
  headersEnv:
    spec.headersEnv === undefined ? null : sortedPairs(spec.headersEnv),
});

const canonicalSpecs = (specs: readonly CustomDetectorSpec[]) =>
  specs.map(canonicalSpec).sort((a, b) => compareStrings(a.id, b.id));

/** Deterministic hash of the stream-affecting configuration — the
 * configHash component of every cache key. */
/** Canonical key order: JSON.stringify follows insertion order, and a
 * provenance rebuilt from a cache row could arrive in another order. */
const canonicalProvenance = (
  provenance: PiReviewProvenance | undefined,
): Record<string, string> | null =>
  provenance === undefined
    ? null
    : {
        providerId: provenance.providerId,
        modelId: provenance.modelId,
        modelRevision: provenance.modelRevision,
        routeFingerprint: provenance.routeFingerprint,
        detectorVersion: provenance.detectorVersion,
        contractVersion: provenance.contractVersion,
      };

/** Pi batch limits and reasoning level: each adds a key only when set to a
 * non-default value, so hashes of existing runs stay byte for byte. */
const piTuning = (input: StreamHashInput) => ({
  ...(input.piBatchMaxFiles === undefined &&
  input.piBatchMaxInputTokens === undefined
    ? {}
    : {
        piBatch: [
          input.piBatchMaxFiles ?? null,
          input.piBatchMaxInputTokens ?? null,
        ],
      }),
  ...(input.piWindowTokens === undefined
    ? {}
    : { piWindowTokens: input.piWindowTokens }),
  ...(input.piThinking === undefined || input.piThinking === DEFAULT_PI_THINKING
    ? {}
    : { piThinking: input.piThinking }),
});

/** Mask width: a key only for a non-default width (golden hashes stay). */
const maskTuning = (input: StreamHashInput) =>
  input.maskEdge === undefined || input.maskEdge === DEFAULT_MASK_EDGE
    ? {}
    : { maskEdge: input.maskEdge };

export const streamConfigHash = (input: StreamHashInput): string =>
  sha256Hex(
    JSON.stringify({
      // Every list hashes deduped and sorted: input noise (a stream listed
      // twice, a repeated domain) must not move cache keys or the resume
      // fingerprint of two runs that behave identically.
      streams: sortedUnique(input.streams),
      ossTools: sortedUnique(input.ossTools ?? OSS_TOOLS),
      internalDomains: sortedUnique(input.internalDomains),
      roster: sortedUnique(input.roster),
      customSpecs: canonicalSpecs(input.customSpecs ?? []),
      piMaxFiles: input.piMaxFiles ?? null,
      ...piTuning(input),
      ...maskTuning(input),
      // Legacy hash fields fixed (ADR 0009): the removed triage mode and
      // its threshold must not change fingerprints of existing scans.
      piMode: "full",
      piTriageThreshold: 0.3,
      piReviewProvenance: canonicalProvenance(input.piReviewProvenance),
      fioTaskTimeoutMs: input.fioTaskTimeoutMs ?? null,
      // Legacy hash field fixed (ADR 0009): the removed laya stream is
      // always absent, exactly as before for scans without it.
      laya: null,
      // A configured gate changes which groups reach Pi, so it MUST enter
      // the fingerprint; an absent one adds no key at all — scans without
      // a gate keep their exact cache and resume hashes (golden values).
      ...(input.piGate === undefined
        ? {}
        : {
            piGate: {
              url: input.piGate.url,
              model: input.piGate.model,
              threshold: input.piGate.threshold,
              questionsVersion: input.piGate.questionsVersion,
              timeoutMs: input.piGate.timeoutMs,
              modelRevision: input.piGate.modelRevision ?? null,
              routeFingerprint: input.piGate.routeFingerprint ?? null,
            },
          }),
      maxFileBytes: input.maxFileBytes,
      // Keep the legacy hash field fixed so unjudged scan fingerprints do
      // not change when this unsupported option disappears.
      judge: "off",
    }),
  );
