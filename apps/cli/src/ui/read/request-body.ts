// Request-body reader for the UI server: bounded buffering, JSON decoding
// and disconnect settlement without leaving the handler parked.

import type { IncomingMessage } from "node:http";

import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import { UiApiError } from "../add-stream/api.js";

const BODY_LIMIT_BYTES = 65_536;

const tooLargeError = (): UiApiError =>
  new UiApiError("payload-too-large", `request body exceeds ${String(BODY_LIMIT_BYTES)} bytes`);

const resolveJsonBody = (
  chunks: readonly Buffer[],
  resolveBody: (value: unknown) => void,
  rejectBody: (error: unknown) => void,
): void => {
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw === "") {
    resolveBody({});
    return;
  }
  try {
    resolveBody(JSON.parse(raw));
  } catch {
    rejectBody(new UiApiError("invalid-json", "request body is not valid JSON"));
  }
};

interface BodyState {
  readonly size: number;
  readonly failed: boolean;
  readonly chunks: readonly Buffer[];
}

interface BodyReader {
  readonly req: IncomingMessage;
  readonly state: StateCell<BodyState>;
  readonly resolveBody: (value: unknown) => void;
  readonly rejectBody: (error: unknown) => void;
}

const rejectOversize = (reader: BodyReader): void => {
  reader.state.set({ ...reader.state.get(), failed: true });
  reader.rejectBody(tooLargeError());
};

const onBodyData = (reader: BodyReader, chunk: Buffer): void => {
  const current = reader.state.get();
  if (current.failed) {
    // Past the cap the chunks are dropped; the 413 handler closes the
    // connection once the response is flushed.
    return;
  }
  const size = current.size + chunk.length;
  if (size > BODY_LIMIT_BYTES) {
    rejectOversize(reader);
    return;
  }
  reader.state.set({ size, failed: false, chunks: [...current.chunks, chunk] });
};

const onBodyEnd = (reader: BodyReader): void => {
  const current = reader.state.get();
  if (current.failed) {
    reader.rejectBody(tooLargeError());
    return;
  }
  resolveJsonBody(current.chunks, reader.resolveBody, reader.rejectBody);
};

const onBodyClose = (reader: BodyReader): void => {
  const current = reader.state.get();
  if (current.failed) {
    reader.rejectBody(tooLargeError());
    return;
  }
  if (!reader.req.readableEnded) {
    reader.rejectBody(new UiApiError("invalid-request", "request body aborted"));
  }
};

/** Direct body-reader settle checks for aborted uploads. */
export const readJsonBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolveBody, rejectBody) => {
    const reader: BodyReader = {
      req,
      state: createStateCell<BodyState>({ size: 0, failed: false, chunks: [] }),
      resolveBody,
      rejectBody,
    };
    req.on("data", (chunk: Buffer) => {
      onBodyData(reader, chunk);
    });
    req.on("end", () => {
      onBodyEnd(reader);
    });
    req.on("error", rejectBody);
    // A client that gives up mid-upload never emits "end" — settle the
    // promise instead of parking the handler on a dead connection. The
    // socket error is not guaranteed to reach `req`, so close without
    // readableEnded means the body read aborted — under the cap that is
    // an invalid request, past it the 413 error still wins.
    req.on("close", () => {
      onBodyClose(reader);
    });
  });
