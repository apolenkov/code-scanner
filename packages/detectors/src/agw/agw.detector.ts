// AGW detector (spec detector-remote-agw): one file → chunks →
// evaluateWithAgw per chunk → position recovery → findings. The detection
// signal is mapping entries (not summary/scores). Errors —
// DetectorResult.error with a typed code, scan() never throws.

import type { Detector, DetectorInput, DetectorResult, RawFindingInput } from "@codescan/core";

import { scanBatch } from "./agw-payload/agw-batch.js";
import type { TextChunk } from "./agw-payload/agw-chunking.js";
import {
  AGW_CHUNK_CHARS,
  AGW_CHUNK_OVERLAP_CHARS,
  chunkText,
  lineStartOffsets,
} from "./agw-payload/agw-chunking.js";
import { AGW_DETECTOR_VERSION, EMPTY_FILE_RESULT, toFindings } from "./agw-payload/agw-findings.js";
import { recoverPositions } from "./agw-payload/agw-position.js";
import type { AgwConfig, AgwFetch } from "./agw-transport/agw.client.js";
import { evaluateWithAgw } from "./agw-transport/agw.client.js";
import { AGW_ERR, AgwError } from "./agw-transport/agw.errors.js";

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

interface ScanChunkRequest {
  readonly chunk: TextChunk;
  readonly config: AgwConfig;
  readonly fetchImpl: AgwFetch;
  readonly lineStarts: readonly number[];
  readonly signal: AbortSignal;
}

const scanChunk = async ({
  chunk,
  config,
  fetchImpl,
  lineStarts,
  signal,
}: ScanChunkRequest): Promise<readonly RawFindingInput[]> => {
  const completed = await evaluateWithAgw(chunk.text, { ...config, signal }, fetchImpl);
  return toFindings(
    recoverPositions(chunk.text, completed.anonymizedText, completed.entities),
    chunk,
    lineStarts,
  );
};

interface ChunkRun {
  readonly findings: RawFindingInput[];
  failed: boolean;
  error: unknown;
}

interface ChunkTarget {
  readonly config: AgwConfig;
  readonly fetchImpl: AgwFetch;
  readonly lineStarts: readonly number[];
  readonly signal: AbortSignal;
}

const scanChunkOf = (chunk: TextChunk, target: ChunkTarget) => ({
  chunk,
  config: target.config,
  fetchImpl: target.fetchImpl,
  lineStarts: target.lineStarts,
  signal: target.signal,
});

const scanChunks = async (chunks: readonly TextChunk[], target: ChunkTarget): Promise<ChunkRun> => {
  const run: ChunkRun = { findings: [], failed: false, error: undefined };
  await chunks.reduce(
    (previous, chunk) =>
      previous.then(async () => {
        if (run.failed) {
          return;
        }
        try {
          const findings = await scanChunk(scanChunkOf(chunk, target));
          findings.forEach((finding) => {
            run.findings.push(finding);
          });
        } catch (error) {
          run.failed = true;
          run.error = error;
        }
      }),
    Promise.resolve(),
  );
  return run;
};

interface ScanFileRequest {
  readonly input: DetectorInput;
  readonly options: AgwDetectorOptions;
  readonly config: AgwConfig;
  readonly fetchImpl: AgwFetch;
}

const scanChunked = async ({
  input,
  options,
  config,
  fetchImpl,
}: ScanFileRequest): Promise<DetectorResult> => {
  const chunks = chunkText(
    input.item.text,
    options.chunkChars ?? AGW_CHUNK_CHARS,
    options.overlapChars ?? AGW_CHUNK_OVERLAP_CHARS,
  );
  const lineStarts = lineStartOffsets(input.item.text);
  const run = await scanChunks(chunks, {
    config,
    fetchImpl,
    lineStarts,
    signal: input.signal,
  });
  if (run.failed) {
    return {
      status: "error",
      code: errorCode(run.error),
      ...(run.findings.length === 0 ? {} : { findings: run.findings }),
    };
  }
  return { status: "ok", findings: run.findings };
};

const scanFile = async (request: ScanFileRequest): Promise<DetectorResult> => {
  // An empty file carries nothing worth a remote call — the service
  // rejects empty submits with an HTTP error, so skip instead of
  // producing a noise error verdict.
  if (request.input.item.text.length === 0) {
    return EMPTY_FILE_RESULT;
  }
  try {
    return await scanChunked(request);
  } catch (error) {
    return { status: "error", code: errorCode(error) };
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
    scanFile({ input, options, config, fetchImpl });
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
          submit: (text, signal) => evaluateWithAgw(text, { ...config, signal }, fetchImpl),
          chunkChars,
        }),
    },
  };
};
