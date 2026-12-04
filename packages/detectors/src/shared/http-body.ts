// Streamed response-body reading with a hard byte cap — the shared
// transport rule for HTTP-based detector streams (custom http.adapter,
// agw transport). Each stream passes its own abort and
// overflow error factories, so the typed *-response-overflow code stays
// stream-local while the cap mechanics exist exactly once.

interface CappedBodyOptions {
  /** Response body cap in bytes. */
  readonly maxBytes: number;
  /** Shared deadline/abort signal for the read. */
  readonly signal: AbortSignal;
  /** Error thrown when the shared signal fires mid-read. */
  readonly abortError: () => Error;
  /** Error thrown when the body exceeds maxBytes — the stream's
   * *-response-overflow. */
  readonly overflowError: () => Error;
}

/** Rejects with abortError() the moment `signal` fires; a non-abort inner
 * failure propagates untouched — callers map transport failures
 * themselves (each stream keeps its own *-http-failed semantics). */
const abortable = <T>(
  pending: Promise<T>,
  signal: AbortSignal,
  abortError: () => Error,
): Promise<T> => {
  if (signal.aborted) {
    void pending.catch(() => undefined);
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(signal.aborted ? abortError() : error);
      },
    );
  });
};

/** Streamed body → text, cancelling on overflow so an unbounded body is
 * never ingested whole. */
const readStreamCapped = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  options: CappedBodyOptions,
): Promise<string> => {
  const chunks: Uint8Array[] = [];
  // eslint-disable-next-line no-restricted-syntax -- running byte total across streamed chunks.
  let total = 0;
  for (;;) {
    const { done, value } = await abortable(
      reader.read(),
      options.signal,
      options.abortError,
    );
    if (done) {
      return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString(
        "utf8",
      );
    }
    total += value.byteLength;
    if (total > options.maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw options.overflowError();
    }
    chunks.push(value);
  }
};

/**
 * Response body → text with a hard byte cap. Falls back to text() for
 * body-less fakes in tests.
 */
export const readCappedBody = async (
  response: Response,
  options: CappedBodyOptions,
): Promise<string> => {
  if (response.body === null) {
    const text = await abortable(
      response.text(),
      options.signal,
      options.abortError,
    );
    if (Buffer.byteLength(text, "utf8") > options.maxBytes) {
      throw options.overflowError();
    }
    return text;
  }
  const reader = response.body.getReader();
  try {
    return await readStreamCapped(reader, options);
  } finally {
    reader.releaseLock();
  }
};
