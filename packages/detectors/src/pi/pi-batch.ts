// Pi batch mode — on by default since ADR 0011, off via `--no-pi-batch`
// (spec detector-pi-agent "Pi batch mode" /
// "batch request and response" / "batch-mode accounting"): a
// `scanBatch` implementation that packs several small files into one
// `/skill:code-secret-scan-batch` call and distributes the verdict — and
// its token usage — back over the members in input order. The package
// call itself is never retried; a package-level failure falls back to
// the ordinary per-file path, and `scanBatch` never throws.

import type { DetectorInput, DetectorResult } from "@codescan/core";

import { PI_DIAGNOSTICS } from "./pi.constants.js";
import type {
  PiBatchLimits,
  PiBatchPackLimits,
  PiModelLimits,
} from "./pi-batch-pack.js";
import { estimateTokens, packBatchMembers } from "./pi-batch-pack.js";
import type { BatchResultSlots } from "./pi-batch-results.js";
import {
  BATCH_CANCELLED,
  distribute,
  mergeSpentUsage,
  withFallbackDiagnostic,
} from "./pi-batch-results.js";
import type { PiBatchEntry } from "./pi-batch-verdict.js";
import { parsePiBatchVerdict, verifyBatchMember } from "./pi-batch-verdict.js";
import type { PiMessageContext } from "./pi-message.js";
import {
  isPiStopReasonOk,
  piStopReasonCode,
  runPiMessage,
} from "./pi-message.js";
import { buildPiBatchSkillInvocation } from "./skill-invocation.js";

export interface PiBatchPorts {
  /** The ordinary per-file path — solo members and the package fallback. */
  readonly scanFile: (input: DetectorInput) => Promise<DetectorResult>;
  /** Spawn context bound to the batch skill and its timeout. */
  readonly batchContext: PiMessageContext;
  readonly limits: PiBatchLimits;
  readonly modelLimits: () => Promise<PiModelLimits>;
  readonly version: string;
}

interface Usage {
  readonly input: number;
  readonly output: number;
}

type BatchCallOutcome =
  | {
      readonly ok: true;
      readonly entries: readonly PiBatchEntry[];
      readonly usage: Usage;
    }
  | { readonly ok: false; readonly code: string; readonly usage?: Usage };

/** One package call: returns the parsed verdict entries or the failure
 * code plus the usage the call already spent. Process and transport
 * failures arrive as a result object — this function does not throw. */
const callSubBatch = async (
  texts: readonly string[],
  ports: PiBatchPorts,
  signal: AbortSignal,
): Promise<BatchCallOutcome> => {
  const run = await runPiMessage(
    { item: { text: "" }, signal },
    ports.batchContext,
    buildPiBatchSkillInvocation(texts, ports.batchContext.domainHint),
  );
  if (!run.ok) {
    return { ok: false, code: run.code };
  }
  const message = run.message;
  if (!isPiStopReasonOk(message.stopReason)) {
    return {
      ok: false,
      code: piStopReasonCode(message.stopReason, message.errorMessage),
      usage: message.usage,
    };
  }
  const verdict = parsePiBatchVerdict(message.text, texts.length);
  return verdict.ok
    ? { ok: true, entries: verdict.entries, usage: message.usage }
    : { ok: false, code: PI_DIAGNOSTICS.verdictInvalid, usage: message.usage };
};

/** Any package-level failure sends every member through the ordinary
 * per-file path — the package call itself is never retried. Each member
 * carries `pi-batch-fallback`; the spent package usage merges into the
 * first member's own result. An aborted member is skipped outright —
 * no new process may be started for it. */
const fallbackMembers = async (
  slots: BatchResultSlots,
  inputs: readonly DetectorInput[],
  members: readonly number[],
  spent: Usage | undefined,
  ports: PiBatchPorts,
): Promise<void> => {
  for (const [position, member] of members.entries()) {
    const input = inputs[member];
    if (input === undefined) {
      continue;
    }
    if (input.signal.aborted) {
      slots[member] = BATCH_CANCELLED;
      continue;
    }
    const result = await ports.scanFile(input);
    slots[member] = withFallbackDiagnostic(
      position === 0 ? mergeSpentUsage(result, spent) : result,
    );
  }
};

const runSubBatch = async (
  slots: BatchResultSlots,
  inputs: readonly DetectorInput[],
  members: readonly number[],
  ports: PiBatchPorts,
): Promise<void> => {
  const memberInputs = members.flatMap((index) => {
    const input = inputs[index];
    return input === undefined ? [] : [input];
  });
  const first = memberInputs[0];
  if (first === undefined) {
    return;
  }
  const texts = memberInputs.map((input) => input.item.text);
  const outcome = await callSubBatch(texts, ports, first.signal);
  if (!outcome.ok) {
    await fallbackMembers(slots, inputs, members, outcome.usage, ports);
    return;
  }
  const verifications = outcome.entries.map((entry) =>
    verifyBatchMember(entry, texts[entry.file - 1] ?? "", texts),
  );
  if (verifications.some((verification) => verification.unverifiable)) {
    await fallbackMembers(slots, inputs, members, outcome.usage, ports);
    return;
  }
  distribute(
    slots,
    members,
    outcome.entries,
    verifications,
    outcome.usage,
    ports.version,
  );
};

/** Each planned group: a singleton answers through the ordinary per-file
 * path, a multi-member group through one package call. Sequential —
 * the stream's single semaphore slot bounds concurrency upstream. */
const runGroups = async (
  slots: BatchResultSlots,
  inputs: readonly DetectorInput[],
  groups: readonly (readonly number[])[],
  packable: readonly number[],
  ports: PiBatchPorts,
): Promise<void> => {
  for (const group of groups) {
    const members = group.flatMap((local) => {
      const member = packable[local];
      return member === undefined ? [] : [member];
    });
    const first = members[0];
    if (members.length === 1 && first !== undefined) {
      const input = inputs[first];
      if (input !== undefined) {
        slots[first] = await ports.scanFile(input);
      }
    } else if (members.length > 1) {
      await runSubBatch(slots, inputs, members, ports);
    }
  }
};

/** Members excluded from packing (empty text) and any still-unanswered
 * slots go through the ordinary path; aborted members are skipped
 * outright — `pi-scan-aborted` without a new process. */
const fillOrdinary = async (
  slots: BatchResultSlots,
  inputs: readonly DetectorInput[],
  scanFile: PiBatchPorts["scanFile"],
): Promise<void> => {
  for (const index of inputs.keys()) {
    const input = inputs[index];
    if (slots[index] === undefined && input !== undefined) {
      slots[index] = input.signal.aborted
        ? BATCH_CANCELLED
        : await scanFile(input);
    }
  }
};

/**
 * Builds `Detector.batching.scanBatch` for the batch-enabled Pi detector.
 * Returns one result per input in input order and never throws — an
 * internal slip is a bounded `pi-error` per still-unanswered member.
 */
export const createPiBatchScan = (
  ports: PiBatchPorts,
): ((
  inputs: readonly DetectorInput[],
) => Promise<readonly DetectorResult[]>) => {
  // eslint-disable-next-line no-restricted-syntax -- lazy one-time read of models.json
  let cached: Promise<PiBatchPackLimits> | undefined;
  const resolvedLimits = (): Promise<PiBatchPackLimits> => {
    cached ??= ports
      .modelLimits()
      .then((model) => ({ ...ports.limits, ...model }));
    return cached;
  };

  return async (inputs) => {
    const slots: BatchResultSlots = inputs.map(() => undefined);
    try {
      const packable = inputs.flatMap((input, index) =>
        input.item.text.length === 0 || input.signal.aborted ? [] : [index],
      );
      const estimates = packable.map((index) =>
        estimateTokens(inputs[index]?.item.text ?? ""),
      );
      const groups = packBatchMembers(estimates, await resolvedLimits());
      await runGroups(slots, inputs, groups, packable, ports);
      await fillOrdinary(slots, inputs, ports.scanFile);
    } catch {
      for (const index of inputs.keys()) {
        slots[index] ??= { status: "error", code: "pi-error" };
      }
    }
    return inputs.map(
      (_, index) =>
        slots[index] ?? { status: "error" as const, code: "pi-error" },
    );
  };
};
