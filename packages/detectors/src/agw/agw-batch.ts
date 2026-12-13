// Batch scan for the AGW detector (spec detector-remote-agw-batching "packing of
// small files"): small files share one request, findings are split back
// to each file by offsets. A failed or unattributable packed request
// falls back to per-file scans — except for systemic errors, where
// retrying every member would only hammer the service.

import type { DetectorInput, DetectorResult } from "@codescan/core";

import type { AgwCompleted } from "./agw.client.js";
import { AGW_ERR, AgwError } from "./agw.errors.js";
import { lineStartOffsets } from "./agw-chunking.js";
import { EMPTY_FILE_RESULT, toFindings } from "./agw-findings.js";
import type { PackedRequest } from "./agw-pack.js";
import { packTexts, splitPackedEntities } from "./agw-pack.js";
import { ambiguousSpans, recoverPositions } from "./agw-position.js";

/** Errors that say nothing about a member's content: the same request
 * per file would fail the same way, so every member gets the code. */
const SYSTEMIC = new Set<string>([
  AGW_ERR.auth,
  AGW_ERR.verificationRequired,
  AGW_ERR.rateLimited,
  AGW_ERR.serverError,
  AGW_ERR.deadline,
  AGW_ERR.fetchFailed,
]);

interface BatchPorts {
  /** The per-file path — also the fallback. */
  readonly scanFile: (input: DetectorInput) => Promise<DetectorResult>;
  /** One request for one text. */
  readonly submit: (text: string, signal: AbortSignal) => Promise<AgwCompleted>;
  readonly chunkChars: number;
}

const WHOLE = { offset: 0, startLine: 1 } as const;

/** Members holding occurrences of an entity AGW did not replace
 * everywhere, when those occurrences span more than one member: which
 * member the finding belongs to is then a guess. */
const ambiguousMembers = (
  request: PackedRequest,
  completed: AgwCompleted,
): readonly number[] => {
  const touched = new Set<number>();
  for (const entity of completed.entities) {
    const spans = ambiguousSpans(request.text, completed.anonymizedText, [
      entity,
    ]);
    const members = new Set(
      request.members
        .filter((member) =>
          spans.some(
            ({ offset, length }) =>
              member.start < offset + length && offset < member.end,
          ),
        )
        .map((member) => member.index),
    );
    if (members.size > 1) for (const index of members) touched.add(index);
  }
  return [...touched];
};

/** Results for the members the packed request answered; the rest (an
 * entity touched them across the separator) are returned in `rescan`.
 * Undefined when nothing can be attributed. */
const memberResults = (
  request: PackedRequest,
  inputs: readonly DetectorInput[],
  completed: AgwCompleted,
):
  | {
      readonly answered: ReadonlyMap<number, DetectorResult>;
      readonly rescan: readonly number[];
    }
  | undefined => {
  const split = splitPackedEntities(
    request,
    recoverPositions(
      request.text,
      completed.anonymizedText,
      completed.entities,
    ),
  );
  if (split === undefined) return undefined;
  const rescan = new Set([
    ...split.rescan,
    ...ambiguousMembers(request, completed),
  ]);
  const answered = new Map<number, DetectorResult>();
  for (const { index } of request.members) {
    if (rescan.has(index)) continue;
    const text = inputs[index]?.item.text ?? "";
    const findings = toFindings(
      split.byMember.get(index) ?? [],
      { ...WHOLE, text },
      lineStartOffsets(text),
    );
    answered.set(index, { status: "ok", findings });
  }
  return { answered, rescan: [...rescan] };
};

/** The code of a packed-request failure that must not be retried per
 * file; undefined when the members should be rescanned individually. */
const systemicCode = (
  error: unknown,
  signal: AbortSignal,
): string | undefined => {
  const code = error instanceof AgwError ? error.code : AGW_ERR.internal;
  return signal.aborted || SYSTEMIC.has(code) ? code : undefined;
};

const scanEach = async (
  indices: readonly number[],
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
  into: Map<number, DetectorResult>,
): Promise<void> => {
  for (const index of indices) {
    const input = inputs[index];
    if (input !== undefined) into.set(index, await ports.scanFile(input));
  }
};

const scanPack = async (
  request: PackedRequest,
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
): Promise<ReadonlyMap<number, DetectorResult>> => {
  const signal = inputs[request.members[0]?.index ?? 0]?.signal;
  if (signal === undefined) return new Map();
  const results = new Map<number, DetectorResult>();
  const all = request.members.map(({ index }) => index);
  try {
    const placed = memberResults(
      request,
      inputs,
      await ports.submit(request.text, signal),
    );
    if (placed !== undefined) {
      for (const [index, result] of placed.answered) results.set(index, result);
      await scanEach(placed.rescan, inputs, ports, results);
      return results;
    }
  } catch (error) {
    const code = systemicCode(error, signal);
    if (code !== undefined) {
      return new Map(
        all.map((index) => [index, { status: "error", code } as const]),
      );
    }
  }
  // Only the members without a result: the packed request may already
  // have answered some of them, and a failed rescan must not re-issue
  // requests for, or overwrite, those results.
  await scanEach(
    all.filter((index) => !results.has(index)),
    inputs,
    ports,
    results,
  );
  return results;
};

/** A pack of one is the ordinary per-file request, byte for byte. */
const scanAlone = async (
  request: PackedRequest,
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
): Promise<ReadonlyMap<number, DetectorResult>> => {
  const index = request.members[0]?.index ?? 0;
  const input = inputs[index];
  return input === undefined
    ? new Map()
    : new Map([[index, await ports.scanFile(input)]]);
};

/** One result per input, in input order. */
export const scanBatch = async (
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
): Promise<readonly DetectorResult[]> => {
  const results = new Map<number, DetectorResult>();
  const packable: { index: number; text: string }[] = [];
  for (const [index, input] of inputs.entries()) {
    const { length } = input.item.text;
    if (length === 0) results.set(index, EMPTY_FILE_RESULT);
    else if (length > ports.chunkChars) {
      results.set(index, await ports.scanFile(input));
    } else packable.push({ index, text: input.item.text });
  }
  for (const request of packTexts(packable, ports.chunkChars)) {
    const single = request.members.length === 1;
    const packed = single
      ? await scanAlone(request, inputs, ports)
      : await scanPack(request, inputs, ports);
    for (const [index, result] of packed) results.set(index, result);
  }
  return inputs.map(
    (_, index) =>
      results.get(index) ?? { status: "error", code: AGW_ERR.internal },
  );
};
