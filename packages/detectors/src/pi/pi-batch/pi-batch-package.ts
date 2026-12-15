// One package call of the pi batch mode plus the per-file fallback path.
import type { DetectorInput } from "@codescan/core";

import { buildPiBatchSkillInvocation } from "../pi-detector/skill-invocation.js";
import { PI_DIAGNOSTICS } from "../pi-domain-hint/pi.constants.js";
import { isPiStopReasonOk, piStopReasonCode, runPiMessage } from "../pi-domain-hint/pi-message.js";
import {
  BATCH_CANCELLED,
  distribute,
  mergeSpentUsage,
  withFallbackDiagnostic,
} from "./pi-batch-results.js";
import type { BatchProgress, FallbackRequest, SubBatchRequest, Usage } from "./pi-batch-state.js";
import { setSlot, tryStep } from "./pi-batch-state.js";
import type { PiBatchEntry } from "./pi-batch-verdict.js";
import { parsePiBatchVerdict, verifyBatchMember } from "./pi-batch-verdict.js";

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
  ports: SubBatchRequest["ports"],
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

interface FallbackState {
  readonly progress: BatchProgress;
  readonly position: number;
}

const fallbackMember = async (
  state: FallbackState,
  member: number,
  request: FallbackRequest,
): Promise<FallbackState> => {
  if (state.progress.failed) {
    return state;
  }
  const input = request.inputs[member];
  if (input === undefined) {
    return { ...state, position: state.position + 1 };
  }
  if (input.signal.aborted) {
    return {
      progress: {
        slots: setSlot(state.progress.slots, member, BATCH_CANCELLED),
        failed: false,
      },
      position: state.position + 1,
    };
  }
  const progress = await tryStep(state.progress.slots, async () => {
    const result = await request.ports.scanFile(input);
    const tagged = state.position === 0 ? mergeSpentUsage(result, request.spent) : result;
    return setSlot(state.progress.slots, member, withFallbackDiagnostic(tagged));
  });
  return { progress, position: state.position + 1 };
};

/** Any package-level failure sends every member through the ordinary
 * per-file path — the package call itself is never retried. Each member
 * carries `pi-batch-fallback`; the spent package usage merges into the
 * first member's own result. An aborted member is skipped outright —
 * no new process may be started for it. */
const fallbackMembers = async (request: FallbackRequest): Promise<BatchProgress> => {
  const final = await request.members.reduce(
    (previous, member) => previous.then((state) => fallbackMember(state, member, request)),
    Promise.resolve<FallbackState>({
      progress: { slots: request.slots, failed: false },
      position: 0,
    }),
  );
  return final.progress;
};

const handleCallOutcome = async (
  request: SubBatchRequest,
  texts: readonly string[],
  outcome: BatchCallOutcome,
): Promise<BatchProgress> => {
  if (!outcome.ok) {
    return fallbackMembers({ ...request, spent: outcome.usage });
  }
  const verifications = outcome.entries.map((entry) =>
    verifyBatchMember(entry, texts[entry.file - 1] ?? "", texts),
  );
  if (verifications.some((verification) => verification.unverifiable)) {
    return fallbackMembers({ ...request, spent: outcome.usage });
  }
  return tryStep(request.slots, () =>
    Promise.resolve(
      distribute({
        slots: request.slots,
        members: request.members,
        entries: outcome.entries,
        verifications,
        usage: outcome.usage,
        version: request.ports.version,
      }),
    ),
  );
};

export const runSubBatch = async (request: SubBatchRequest): Promise<BatchProgress> => {
  try {
    const memberInputs: readonly DetectorInput[] = request.members.flatMap((index) => {
      const input = request.inputs[index];
      return input === undefined ? [] : [input];
    });
    const first = memberInputs[0];
    if (first === undefined) {
      return { slots: request.slots, failed: false };
    }
    const texts = memberInputs.map((input) => input.item.text);
    const outcome = await callSubBatch(texts, request.ports, first.signal);
    return await handleCallOutcome(request, texts, outcome);
  } catch {
    return { slots: request.slots, failed: true };
  }
};
