// Batch execution internals for pi batch mode: sequential group runs,
// ordinary fill and immutable slot mapping.
import type { DetectorInput } from "@codescan/core";

import type { PiBatchPackLimits } from "./pi-batch-pack.js";
import { estimateTokens, packBatchMembers } from "./pi-batch-pack.js";
import { runSubBatch } from "./pi-batch-package.js";
import type { BatchResultSlots } from "./pi-batch-results.js";
import { BATCH_CANCELLED } from "./pi-batch-results.js";
import type { BatchProgress, PiBatchPorts } from "./pi-batch-state.js";
import { setSlot, tryStep } from "./pi-batch-state.js";

interface GroupsRequest {
  readonly slots: BatchResultSlots;
  readonly inputs: readonly DetectorInput[];
  readonly groups: readonly (readonly number[])[];
  readonly packable: readonly number[];
  readonly ports: PiBatchPorts;
}

const runGroup = async (
  slots: BatchResultSlots,
  group: readonly number[],
  request: GroupsRequest,
): Promise<BatchProgress> => {
  const members = group.flatMap((local) => {
    const member = request.packable[local];
    return member === undefined ? [] : [member];
  });
  const first = members[0];
  if (members.length === 1 && first !== undefined) {
    const input = request.inputs[first];
    if (input === undefined) {
      return { slots, failed: false };
    }
    return tryStep(slots, async () => {
      const result = await request.ports.scanFile(input);
      return setSlot(slots, first, result);
    });
  }
  if (members.length > 1) {
    return runSubBatch({
      slots,
      inputs: request.inputs,
      members,
      ports: request.ports,
    });
  }
  return { slots, failed: false };
};

/** Each planned group: a singleton answers through the ordinary per-file
 * path, a multi-member group through one package call. Sequential —
 * the stream's single semaphore slot bounds concurrency upstream. */
const runGroups = async (request: GroupsRequest): Promise<BatchProgress> => {
  const final = await request.groups.reduce(
    (previous, group) =>
      previous.then((progress) =>
        progress.failed ? progress : runGroup(progress.slots, group, request),
      ),
    Promise.resolve<BatchProgress>({ slots: request.slots, failed: false }),
  );
  return final;
};

interface FillRequest {
  readonly slots: BatchResultSlots;
  readonly inputs: readonly DetectorInput[];
  readonly scanFile: PiBatchPorts["scanFile"];
}

const fillIndex = async (
  progress: BatchProgress,
  index: number,
  request: FillRequest,
): Promise<BatchProgress> => {
  if (progress.failed) {
    return progress;
  }
  const input = request.inputs[index];
  if (progress.slots[index] !== undefined || input === undefined) {
    return progress;
  }
  if (input.signal.aborted) {
    return { slots: setSlot(progress.slots, index, BATCH_CANCELLED), failed: false };
  }
  return tryStep(progress.slots, async () => {
    const result = await request.scanFile(input);
    return setSlot(progress.slots, index, result);
  });
};

/** Members excluded from packing (empty or over the byte cap) and any still-unanswered
 * slots go through the ordinary path; aborted members are skipped
 * outright — `pi-scan-aborted` without a new process. */
const fillOrdinary = async (request: FillRequest): Promise<BatchProgress> => {
  const final = await Array.from(request.inputs.keys()).reduce(
    (previous, index) => previous.then((progress) => fillIndex(progress, index, request)),
    Promise.resolve<BatchProgress>({ slots: request.slots, failed: false }),
  );
  return final;
};

/** Members left out of the packs take the ordinary path: it owns the
 * `pi-file-too-large` answer. */
const packableIndices = (
  inputs: readonly DetectorInput[],
  maxFileBytes: number,
): readonly number[] =>
  inputs.flatMap((input, index) =>
    input.item.text.length === 0 ||
    input.signal.aborted ||
    Buffer.byteLength(input.item.text, "utf8") > maxFileBytes
      ? []
      : [index],
  );

const estimatesOf = (
  inputs: readonly DetectorInput[],
  packable: readonly number[],
): readonly number[] => packable.map((index) => estimateTokens(inputs[index]?.item.text ?? ""));

export const executeBatch = async (
  inputs: readonly DetectorInput[],
  ports: PiBatchPorts,
  limits: Promise<PiBatchPackLimits>,
): Promise<BatchResultSlots> => {
  const empty: BatchResultSlots = inputs.map(() => undefined);
  try {
    const packable = packableIndices(inputs, ports.maxFileBytes);
    const groups = packBatchMembers(estimatesOf(inputs, packable), await limits);
    const afterGroups = await runGroups({ slots: empty, inputs, groups, packable, ports });
    if (afterGroups.failed) {
      return afterGroups.slots;
    }
    const final = await fillOrdinary({
      slots: afterGroups.slots,
      inputs,
      scanFile: ports.scanFile,
    });
    return final.slots;
  } catch {
    return inputs.map(() => undefined);
  }
};

export const resolveLimits = (ports: PiBatchPorts): Promise<PiBatchPackLimits> =>
  Promise.resolve()
    .then(() => ports.modelLimits())
    .then((model) => ({ ...ports.limits, ...model }));
