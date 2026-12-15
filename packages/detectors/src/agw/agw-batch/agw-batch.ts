// Batch scan for the AGW detector (spec detector-remote-agw-batching "packing of
// small files"): small files share one request, findings are split back
// to each file by offsets. A failed or unattributable packed request
// falls back to per-file scans — except for systemic errors, where
// retrying every member would only hammer the service.

import type { DetectorInput, DetectorResult } from "@codescan/core";

import type { AgwCompleted } from "../agw-transport/agw.client.js";
import { AGW_ERR, AgwError } from "../agw-transport/agw.errors.js";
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

export interface BatchPorts {
  /** The per-file path — also the fallback. */
  readonly scanFile: (input: DetectorInput) => Promise<DetectorResult>;
  /** One request for one text. */
  readonly submit: (text: string, signal: AbortSignal) => Promise<AgwCompleted>;
  readonly chunkChars: number;
}

const WHOLE = { offset: 0, startLine: 1 } as const;

const unique = (values: readonly number[]): readonly number[] => [...new Set(values)];

/** Members holding occurrences of an entity AGW did not replace
 * everywhere, when those occurrences span more than one member: which
 * member the finding belongs to is then a guess. */
const ambiguousMembers = (request: PackedRequest, completed: AgwCompleted): readonly number[] => {
  const touched = completed.entities.flatMap((entity) => {
    const spans = ambiguousSpans(request.text, completed.anonymizedText, [entity]);
    const members = request.members
      .filter((member) =>
        spans.some(({ offset, length }) => member.start < offset + length && offset < member.end),
      )
      .map((member) => member.index);
    return members.length > 1 ? members : [];
  });
  return unique(touched);
};

interface MemberResults {
  readonly answered: ReadonlyMap<number, DetectorResult>;
  readonly rescan: readonly number[];
}

/** Results for the members the packed request answered; the rest (an
 * entity touched them across the separator) are returned in `rescan`.
 * Undefined when nothing can be attributed. */
const memberResults = (
  request: PackedRequest,
  inputs: readonly DetectorInput[],
  completed: AgwCompleted,
): MemberResults | undefined => {
  const split = splitPackedEntities(
    request,
    recoverPositions(request.text, completed.anonymizedText, completed.entities),
  );
  if (split === undefined) return undefined;
  const rescan = unique([...split.rescan, ...ambiguousMembers(request, completed)]);
  const rescanSet = new Set(rescan);
  const entries = request.members
    .filter(({ index }) => !rescanSet.has(index))
    .map(({ index }) => {
      const text = inputs[index]?.item.text ?? "";
      const findings = toFindings(
        split.byMember.get(index) ?? [],
        { ...WHOLE, text },
        lineStartOffsets(text),
      );
      return [index, { status: "ok", findings } as const] as const;
    });
  return { answered: new Map(entries), rescan };
};

/** The code of a packed-request failure that must not be retried per
 * file; undefined when the members should be rescanned individually. */
const systemicCode = (error: unknown, signal: AbortSignal): string | undefined => {
  const code = error instanceof AgwError ? error.code : AGW_ERR.internal;
  return signal.aborted || SYSTEMIC.has(code) ? code : undefined;
};

interface ScanEachRequest {
  readonly indices: readonly number[];
  readonly inputs: readonly DetectorInput[];
  readonly ports: BatchPorts;
  readonly into: Map<number, DetectorResult>;
}

interface ScanEachOneRequest {
  readonly index: number;
  readonly inputs: readonly DetectorInput[];
  readonly ports: BatchPorts;
  readonly into: Map<number, DetectorResult>;
}

const scanEachOne = async ({ index, inputs, ports, into }: ScanEachOneRequest): Promise<void> => {
  const input = inputs[index];
  if (input === undefined) return;
  into.set(index, await ports.scanFile(input));
};

const scanEach = async ({
  indices,
  inputs,
  ports,
  into,
}: ScanEachRequest): Promise<ReadonlyMap<number, DetectorResult>> => {
  await indices.reduce(
    (previous, index) => previous.then(() => scanEachOne({ index, inputs, ports, into })),
    Promise.resolve(),
  );
  return into;
};

const systemicErrors = (
  all: readonly number[],
  code: string,
): ReadonlyMap<number, DetectorResult> =>
  new Map(all.map((index) => [index, { status: "error", code } as const] as const));

interface RunPlacedRequest {
  readonly placed: MemberResults;
  readonly inputs: readonly DetectorInput[];
  readonly ports: BatchPorts;
  readonly into: Map<number, DetectorResult>;
}

const runPlacedRescan = async ({
  placed,
  inputs,
  ports,
  into,
}: RunPlacedRequest): Promise<ReadonlyMap<number, DetectorResult>> => {
  placed.answered.forEach((result, index) => {
    into.set(index, result);
  });
  await scanEach({ indices: placed.rescan, inputs, ports, into });
  return into;
};

const scanPack = async (
  request: PackedRequest,
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
): Promise<ReadonlyMap<number, DetectorResult>> => {
  const signal = inputs[request.members[0]?.index ?? 0]?.signal;
  if (signal === undefined) return new Map();
  const all = request.members.map(({ index }) => index);
  const results = new Map<number, DetectorResult>();
  try {
    const placed = memberResults(request, inputs, await ports.submit(request.text, signal));
    if (placed !== undefined) {
      return await runPlacedRescan({ placed, inputs, ports, into: results });
    }
  } catch (error) {
    const code = systemicCode(error, signal);
    if (code !== undefined) return systemicErrors(all, code);
  }
  const missing = all.filter((index) => !results.has(index));
  return await scanEach({ indices: missing, inputs, ports, into: results });
};

/** A pack of one is the ordinary per-file request, byte for byte. */
const scanAlone = async (
  request: PackedRequest,
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
): Promise<ReadonlyMap<number, DetectorResult>> => {
  const index = request.members[0]?.index ?? 0;
  const input = inputs[index];
  return input === undefined ? new Map() : new Map([[index, await ports.scanFile(input)]]);
};

interface ClassifyState {
  readonly results: Map<number, DetectorResult>;
  readonly packable: { readonly index: number; readonly text: string }[];
}

interface ClassifyInput {
  readonly state: ClassifyState;
  readonly index: number;
  readonly input: DetectorInput;
  readonly ports: BatchPorts;
}

const classifyInput = async ({ state, index, input, ports }: ClassifyInput): Promise<void> => {
  const { length } = input.item.text;
  if (length === 0) {
    state.results.set(index, EMPTY_FILE_RESULT);
    return;
  }
  if (length > ports.chunkChars) {
    state.results.set(index, await ports.scanFile(input));
    return;
  }
  state.packable.push({ index, text: input.item.text });
};

interface MergePacked {
  readonly results: Map<number, DetectorResult>;
  readonly request: PackedRequest;
  readonly inputs: readonly DetectorInput[];
  readonly ports: BatchPorts;
}

const mergePacked = async ({ results, request, inputs, ports }: MergePacked): Promise<void> => {
  const packed =
    request.members.length === 1
      ? await scanAlone(request, inputs, ports)
      : await scanPack(request, inputs, ports);
  packed.forEach((result, index) => {
    results.set(index, result);
  });
};

/** One result per input, in input order. */
export const scanBatch = async (
  inputs: readonly DetectorInput[],
  ports: BatchPorts,
): Promise<readonly DetectorResult[]> => {
  const state: ClassifyState = { results: new Map(), packable: [] };
  await inputs.reduce(
    (previous, input, index) => previous.then(() => classifyInput({ state, index, input, ports })),
    Promise.resolve(),
  );
  await packTexts(state.packable, ports.chunkChars).reduce(
    (previous, request) =>
      previous.then(() => mergePacked({ results: state.results, request, inputs, ports })),
    Promise.resolve(),
  );
  return inputs.map(
    (_, index) => state.results.get(index) ?? { status: "error", code: AGW_ERR.internal },
  );
};
