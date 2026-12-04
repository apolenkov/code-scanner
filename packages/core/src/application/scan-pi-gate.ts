// Classifier gate in front of Pi (spec pi-classifier-gate): read the same
// bytes the detectors would see, ask the cheap decision model, and turn its
// answer into a selection decision. Every failure is fail-open — a group
// without a verdict goes to Pi, never to a skip.

import { compareStrings } from "./compare.js";
import type {
  PiGate,
  PiGateDecisionStore,
  PiGateInput,
  PiGateOutcome,
} from "./pi-gate.port.js";
import {
  createNullPiGateDecisionStore,
  piGateDecisionKey,
} from "./pi-gate.port.js";
import { safeCode } from "./safe-diagnostic-codes.js";
import type { DispatchScope } from "./scan-dispatch.js";
import { rereadGroup } from "./scan-pipeline.js";
import type {
  FileDiagnostic,
  GroupScan,
  PiGateStatus,
  PiGateUsage,
} from "./scan-types.js";
import { createSemaphore } from "./semaphore.js";

/** One classifier verdict per canonical path. A path with no entry was
 * never classified — no gate, unreadable text or a stop — and its group
 * goes to Pi. */
export type GateDecision =
  | { readonly kind: "score"; readonly score: number }
  | { readonly kind: "failure"; readonly code: string };

const GATE_TRANSPORT_CODE = "pi-gate-error";
const GATE_INVALID_CODE = "pi-gate-invalid";
/** Circuit breaker: the classification failures stopped being isolated —
 * the gate is off for the rest of the run (spec pi-classifier-gate). */
const GATE_DISABLED_CODE = "pi-gate-disabled";
/** Consecutive failures that trip the breaker. A success resets the run. */
const GATE_BREAKER_LIMIT = 3;

const GATE_DIAGNOSTIC_MESSAGES: Readonly<Record<string, string>> = {
  [GATE_TRANSPORT_CODE]:
    "The Pi classifier gate did not answer; the file went to Pi.",
  [GATE_INVALID_CODE]:
    "The Pi classifier gate returned an unusable answer; the file went to Pi.",
  [GATE_DISABLED_CODE]:
    "The Pi classifier gate was disabled after repeated failures; the file went to Pi.",
};

export const gateDiagnostic = (path: string, code: string): FileDiagnostic => ({
  path,
  detector: "pi",
  code,
  message:
    GATE_DIAGNOSTIC_MESSAGES[code] ??
    "The Pi classifier gate failed; the file went to Pi.",
});

/** A first-stage finding forces the Pi review whatever the gate says: the
 * gate saves Pi calls on files that look clean, it never overrules a
 * stream that already found something (spec pi-classifier-gate). */
export const hasFirstStageFinding = (scan: GroupScan): boolean =>
  scan.findings.some((finding) =>
    finding.detectors.some(
      (detector) => detector === "agw" || detector === "oss",
    ),
  );

const toDecision = (outcome: PiGateOutcome): GateDecision =>
  outcome.status === "scored"
    ? { kind: "score", score: outcome.score }
    : {
        kind: "failure",
        code: safeCode(outcome.code, GATE_TRANSPORT_CODE),
      };

/** A throwing port is a contract violation, never a skip. */
const classifyGuarded = async (
  gate: PiGate,
  input: PiGateInput,
): Promise<PiGateOutcome> => {
  try {
    return await gate.classify(input);
  } catch {
    return { status: "error", code: GATE_TRANSPORT_CODE };
  }
};

const isStopped = (scope: DispatchScope): boolean =>
  scope.stop.check() !== undefined || scope.hasFailed();

/** What the run learned from the gate: per-path verdicts plus whether
 * the circuit breaker switched the gate off mid-run. */
export interface GateRun {
  readonly decisions: ReadonlyMap<string, GateDecision>;
  /** True once three consecutive failures tripped the breaker — the
   * gate is off for the remainder of the run (reported as
   * `pi-gate-disabled`). */
  readonly disabled: boolean;
  /** Live-call accounting: cache hits never count, errors count as
   * calls without tokens (spec pi-classifier-gate). */
  readonly usage: PiGateUsage;
}

/** Mutable breaker state: the failure counter reads in completion order;
 * a success zeroes it, the third consecutive failure latches `disabled`. */
interface GateBreaker {
  consecutive: number;
  disabled: boolean;
}

/** Live read of the latch, outside TypeScript's narrowing: `disabled`
 * can flip while a re-read is in flight, so a post-`await` check must
 * observe the field, not the value narrowed before the call. */
const latched = (breaker: GateBreaker): boolean => breaker.disabled;

/** Mutable usage meter — one per run, shared by concurrent groups the
 * same way the breaker is (assignments are synchronous, no interleave). */
interface GateMeter {
  calls: number;
  input: number;
  output: number;
}

/** Fold a live answer into the breaker, the store and the meter. Every
 * call counts — errors too — but only a scored answer feeds the breaker
 * reset, the cache and the token totals. A verdict landing after the
 * breaker latched stays metered and cached for the next run, but a
 * disabled gate selects nothing — the group goes to Pi unclassified. */
const recordOutcome = (
  key: string,
  outcome: PiGateOutcome,
  breaker: GateBreaker,
  store: PiGateDecisionStore,
  meter: GateMeter,
): GateDecision | undefined => {
  meter.calls += 1;
  if (outcome.status === "scored") {
    breaker.consecutive = 0;
    store.set(key, outcome.score);
    if (outcome.usage !== undefined) {
      meter.input += outcome.usage.input;
      meter.output += outcome.usage.output;
    }
    return breaker.disabled
      ? undefined
      : { kind: "score", score: outcome.score };
  }
  breaker.consecutive += 1;
  // The third consecutive failure IS the trip event: that group's
  // decision carries the breaker code. Failures completing after the
  // latch keep their own code — exactly one `pi-gate-disabled`
  // diagnostic exists per run.
  if (breaker.consecutive >= GATE_BREAKER_LIMIT && !breaker.disabled) {
    breaker.disabled = true;
    return { kind: "failure", code: GATE_DISABLED_CODE };
  }
  return toDecision(outcome);
};

/** Classify one group, or record nothing when the bytes are unavailable,
 * the run stopped, or the breaker already latched. A cached verdict
 * answers before the file is even re-read — it never touches the
 * service and does not feed the breaker (it measures live calls). */
const classifyGroup = async (
  scan: GroupScan,
  scope: DispatchScope,
  filesSem: ReturnType<typeof createSemaphore>,
  breaker: GateBreaker,
  store: PiGateDecisionStore,
  meter: GateMeter,
): Promise<GateDecision | undefined> => {
  const { piGate } = scope.deps;
  const gate = scope.config.piGate;
  if (piGate === undefined || gate === undefined || breaker.disabled) {
    return undefined;
  }
  const key = piGateDecisionKey(
    scan.group.canonical.sha256,
    gate,
    piGate.version,
  );
  const cached = store.get(key);
  if (cached !== undefined) return { kind: "score", score: cached };
  const { item } = await rereadGroup(
    scan.group,
    scope.config,
    scope.runDeps,
    filesSem,
  );
  // The breaker can latch while this re-read was in flight — recheck it
  // so a disabled gate never starts a call and never filters a group.
  if (
    item === undefined ||
    scope.stop.check() !== undefined ||
    latched(breaker)
  )
    return undefined;
  const outcome = await classifyGuarded(piGate, {
    path: scan.group.canonical.path,
    text: item.text,
    signal: scope.runDeps.signal,
  });
  return recordOutcome(key, outcome, breaker, store, meter);
};

/** Eligible groups without a first-stage finding, in canonical path
 * order — the gate answers only about these. */
const gateCandidates = (
  firstPass: readonly GroupScan[],
): readonly GroupScan[] =>
  firstPass
    .filter(
      (scan) =>
        scan.group.skippedReason === undefined && !hasFirstStageFinding(scan),
    )
    .slice()
    .sort((left, right) =>
      compareStrings(left.group.canonical.path, right.group.canonical.path),
    );

/** The reported gate state: the resolved status verbatim, flipped to
 * `pi-gate-disabled` when the circuit breaker tripped mid-run (spec
 * pi-classifier-gate). */
export const reportedGateStatus = (
  status: PiGateStatus | undefined,
  gateRun: GateRun | undefined,
): PiGateStatus | undefined => {
  if (gateRun?.disabled !== true) return status;
  return status === undefined
    ? { enabled: false, reason: GATE_DISABLED_CODE }
    : { ...status, enabled: false, reason: GATE_DISABLED_CODE };
};

/** Classify every eligible group that still needs a verdict, bounded by
 * the gate's own concurrency and the shared read semaphore. A missing
 * verdict keeps the group on its way to Pi. */
export const runPiGate = async (
  firstPass: readonly GroupScan[],
  scope: DispatchScope,
): Promise<GateRun | undefined> => {
  const { piGate } = scope.deps;
  if (piGate === undefined || scope.config.piGate === undefined) {
    return undefined;
  }
  const filesSem = createSemaphore(scope.config.concurrency.files);
  const gateSem = createSemaphore(piGate.concurrency);
  const decisions = new Map<string, GateDecision>();
  const breaker: GateBreaker = { consecutive: 0, disabled: false };
  const store =
    scope.runDeps.piGateDecisions ?? createNullPiGateDecisionStore();
  const meter: GateMeter = { calls: 0, input: 0, output: 0 };
  await Promise.all(
    gateCandidates(firstPass).map((scan) =>
      gateSem.run(async () => {
        if (isStopped(scope)) return;
        const decision = await classifyGroup(
          scan,
          scope,
          filesSem,
          breaker,
          store,
          meter,
        );
        if (decision !== undefined) {
          decisions.set(scan.group.canonical.path, decision);
        }
      }),
    ),
  );
  // Best effort: the decisions live in `decisions` for this run already —
  // a failed flush only costs the next run a few cheap classifications.
  await store.flush().catch(() => undefined);
  return { decisions, disabled: breaker.disabled, usage: meter };
};
