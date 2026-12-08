// AGW detector (spec detector-remote-agw): one file → chunks →
// evaluateWithAgw per chunk → position recovery → findings. The detection
// signal is mapping entries (not summary/scores). Errors —
// DetectorResult.error with a typed code, scan() never throws.

import type {
  Detector,
  DetectorInput,
  DetectorResult,
  RawFindingInput,
} from "@codescan/core";

import type { AgwConfig, AgwFetch } from "./agw.client.js";
import { evaluateWithAgw } from "./agw.client.js";
import { AGW_ERR, AgwError } from "./agw.errors.js";
import { scanBatch } from "./agw-batch.js";
import type { TextChunk } from "./agw-chunking.js";
import {
  AGW_CHUNK_CHARS,
  AGW_CHUNK_OVERLAP_CHARS,
  chunkText,
  lineStartOffsets,
} from "./agw-chunking.js";
import {
  AGW_DETECTOR_VERSION,
  EMPTY_FILE_RESULT,
  toFindings,
} from "./agw-findings.js";
import { recoverPositions } from "./agw-position.js";

const DEFAULT_DEADLINE_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_MAX_POLLS = 60;

export interface AgwDetectorOptions {
  /** AGW_API_KEY — read from env in the composition root (CLI), passed in ready-made. */
  readonly apiKey: string;
  readonly userId: string;
  /** From AGW_BASE_URL in the composition root; validated by the client. */
  readonly baseUrl: string;
  /** Chunk size/overlap in UTF-16 code units — configurable (concurrency contract). */
  readonly chunkChars?: number;
  readonly overlapChars?: number;
  readonly deadlineMs?: number;
  readonly pollIntervalMs?: number;
  readonly maxPolls?: number;
  readonly fetchImpl?: AgwFetch;
}

const errorCode = (error: unknown): string =>
  // A non-AgwError came from the detector's own code (chunking, position
  // recovery, config plumbing) — an internal fault, not a transport one.
  error instanceof AgwError ? error.code : AGW_ERR.internal;

const toAgwConfig = (options: AgwDetectorOptions): AgwConfig => ({
  baseUrl: options.baseUrl,
  apiKey: options.apiKey,
  userId: options.userId,
  deadlineMs: options.deadlineMs ?? DEFAULT_DEADLINE_MS,
  pollIntervalMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
  maxPolls: options.maxPolls ?? DEFAULT_MAX_POLLS,
});

const scanChunk = async (
  chunk: TextChunk,
  config: AgwConfig,
  fetchImpl: AgwFetch,
  lineStarts: readonly number[],
  signal: AbortSignal,
): Promise<readonly RawFindingInput[]> => {
  const completed = await evaluateWithAgw(
    chunk.text,
    config,
    fetchImpl,
    signal,
  );
  return toFindings(
    recoverPositions(chunk.text, completed.anonymizedText, completed.entities),
    chunk,
    lineStarts,
  );
};

const scanFile = async (
  input: DetectorInput,
  options: AgwDetectorOptions,
  config: AgwConfig,
  fetchImpl: AgwFetch,
): Promise<DetectorResult> => {
  // An empty file carries nothing worth a remote call — the service
  // rejects empty submits with an HTTP error, so skip instead of
  // producing a noise error verdict.
  if (input.item.text.length === 0) {
    return EMPTY_FILE_RESULT;
  }
  const findings: RawFindingInput[] = [];
  try {
    const chunks = chunkText(
      input.item.text,
      options.chunkChars ?? AGW_CHUNK_CHARS,
      options.overlapChars ?? AGW_CHUNK_OVERLAP_CHARS,
    );
    const lineStarts = lineStartOffsets(input.item.text);
    for (const chunk of chunks) {
      findings.push(
        ...(await scanChunk(
          chunk,
          config,
          fetchImpl,
          lineStarts,
          input.signal,
        )),
      );
    }
    return { status: "ok", findings };
  } catch (error) {
    return {
      status: "error",
      code: errorCode(error),
      ...(findings.length === 0 ? {} : { findings }),
    };
  }
};

/**
 * Creates the agw detector. File chunks are processed sequentially —
 * file-level parallelism is governed by the orchestrator
 * (concurrency.agw); the client deadline covers one chunk cycle.
 */
export const createAgwDetector = (options: AgwDetectorOptions): Detector => {
  const config = toAgwConfig(options);
  const fetchImpl = options.fetchImpl ?? fetch;
  const chunkChars = options.chunkChars ?? AGW_CHUNK_CHARS;
  const scan = (input: DetectorInput): Promise<DetectorResult> =>
    scanFile(input, options, config, fetchImpl);
  return {
    id: "agw",
    version: AGW_DETECTOR_VERSION,
    scan,
    batching: {
      maxItemBytes: chunkChars,
      // Bytes bound UTF-16 units from above; twice the request limit
      // keeps non-ASCII batches near full (the detector re-splits).
      maxBatchBytes: chunkChars * 2,
      scanBatch: (inputs) =>
        scanBatch(inputs, {
          scanFile: scan,
          submit: (text, signal) =>
            evaluateWithAgw(text, config, fetchImpl, signal),
          chunkChars,
        }),
    },
  };
};
